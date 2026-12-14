"""Local speech-to-text sidecar for the Lodestar copilot.

Protocol: one JSON object per line on stdin, one JSON reply per line on stdout (UTF-8). Requests are handled in
order. Every reply carries the request "id" and "ok"; failures add "code" and "error". Logs go to stderr.

Ops:
  hello                                   -> versions and CUDA device count (does not load the model)
  load {model, device, compute_type, cpu_model}
                                          -> {device, model, load_ms}; device "auto" tries CUDA, then the CPU
  transcribe {wav_b64, language, initial_prompt}
                                          -> {text, language, duration_s, transcribe_ms, device}
  unload                                  -> frees the model (VRAM/RAM)
  shutdown                                -> replies and exits

Audio arrives as a WAV in memory (PCM 16-bit, any rate/channels; resampled to 16 kHz mono). Nothing is written to
disk. The model is never downloaded here: "model" must be a local folder with model.bin (resolved by the Node side).
"""

import os

# Before numpy: OpenBLAS reserves one buffer per thread (+~480 MB of private commit with 16 threads) and the only
# BLAS use here is the mel spectrogram (~1 ms per request).
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import base64
import ctypes
import importlib
import io
import json
import sys
import time
import traceback
import wave
from pathlib import Path

import numpy as np

RATE = 16000
OUT = sys.stdout
OUT.reconfigure(encoding="utf-8")
sys.stdout = sys.stderr  # library prints must not corrupt the protocol
sys.stdin.reconfigure(encoding="utf-8")

state = {"model": None, "device": None, "name": None}


class Fail(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def log(*a):
    print("[voice-sidecar]", *a, file=sys.stderr, flush=True)


def reply(obj):
    OUT.write(json.dumps(obj, ensure_ascii=False) + "\n")
    OUT.flush()


def cuda_dlls():
    """cuBLAS/cuDNN come from the nvidia-* pip packages (extra "gpu"); Windows does not find their DLLs by itself.
    Preloading by full path avoids the occasional failed lookup by name inside ctranslate2."""
    for pkg in ("nvidia.cublas", "nvidia.cudnn"):
        try:
            bins = [Path(p) / "bin" for p in importlib.import_module(pkg).__path__]
        except ImportError:
            continue
        for b in filter(Path.is_dir, bins):
            if hasattr(os, "add_dll_directory"):
                os.add_dll_directory(str(b))
            os.environ["PATH"] = f"{b};{os.environ.get('PATH', '')}"
            for dll in ("cublasLt64_12.dll", "cublas64_12.dll", "cudnn64_9.dll"):
                if (b / dll).exists():
                    try:
                        ctypes.WinDLL(str(b / dll))
                    except OSError as e:
                        log("could not preload", dll, e)


def cuda_count():
    try:
        import ctranslate2

        return ctranslate2.get_cuda_device_count()
    except Exception:
        return 0


def op_hello(_req):
    import ctranslate2
    import faster_whisper

    cuda_dlls()
    return {
        "python": sys.version.split()[0],
        "faster_whisper": faster_whisper.__version__,
        "ctranslate2": ctranslate2.__version__,
        "cuda_devices": cuda_count(),
        "loaded": state["name"],
        "device": state["device"],
    }


def check_model_dir(path, what):
    if not path:
        raise Fail("MODEL_MISSING", f"no {what} model folder given")
    p = Path(path)
    if not (p / "model.bin").is_file():
        raise Fail("MODEL_MISSING", f"{what} model not found (no model.bin in {p})")
    return str(p)


def warm(model):
    # Forces cuBLAS/cuDNN (or the CPU kernels) to load now instead of on the player's first request.
    list(model.transcribe(np.zeros(RATE, np.float32))[0])


def op_load(req):
    from faster_whisper import WhisperModel

    model_dir = check_model_dir(req.get("model"), "main")
    device = req.get("device") or "auto"
    if state["model"] is not None and state["name"] == model_dir and device in ("auto", state["device"]):
        return {"device": state["device"], "model": state["name"], "load_ms": 0, "cached": True}
    op_unload(None)
    t0 = time.perf_counter()
    errors = []
    if device in ("auto", "cuda"):
        if cuda_count() < 1:
            errors.append("no CUDA device")
        else:
            cuda_dlls()
            try:
                # int8_float16: half the VRAM of float16 and as fast or faster on an 8 GB card (measured in the Ditto
                # project on an RTX 5060: ~1.2 GB VRAM for large-v3-turbo).
                m = WhisperModel(model_dir, device="cuda", compute_type=req.get("compute_type") or "int8_float16")
                warm(m)
                state.update(model=m, device="cuda", name=model_dir)
            except Exception as e:  # after a CUDA failure, do not retry CUDA in this process (encode can hang)
                errors.append(f"CUDA failed: {e}")
                log("CUDA load failed:", e)
    if state["model"] is None:
        if device == "cuda":
            raise Fail("NO_GPU", "; ".join(errors) or "CUDA unavailable")
        # On the CPU the turbo model takes ~5 s even for short speech (fixed 30 s window): use the small model when
        # the caller gave one.
        cpu_dir = req.get("cpu_model") or model_dir
        cpu_dir = check_model_dir(cpu_dir, "CPU")
        m = WhisperModel(cpu_dir, device="cpu", compute_type="int8")
        warm(m)
        state.update(model=m, device="cpu", name=cpu_dir)
    ms = round((time.perf_counter() - t0) * 1000)
    log("model loaded", state["device"], state["name"], f"{ms} ms")
    return {"device": state["device"], "model": state["name"], "load_ms": ms, "notes": errors}


def op_unload(_req):
    had = state["model"] is not None
    state.update(model=None, device=None, name=None)
    import gc

    gc.collect()
    return {"unloaded": had}


def decode_wav(b64):
    try:
        raw = base64.b64decode(b64, validate=True)
        with wave.open(io.BytesIO(raw), "rb") as w:
            ch, width, rate, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
            frames = w.readframes(n)
    except Exception as e:
        raise Fail("BAD_AUDIO", f"not a PCM WAV: {e}")
    if width != 2:
        raise Fail("BAD_AUDIO", f"expected 16-bit PCM, got {width * 8}-bit")
    a = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
    if ch > 1:
        a = a.reshape(-1, ch).mean(axis=1)
    if rate != RATE and a.size:
        # Linear resampling is enough for speech recognition (the renderer already sends 16 kHz).
        t_new = np.arange(int(round(a.size * RATE / rate))) * (rate / RATE)
        a = np.interp(t_new, np.arange(a.size), a).astype(np.float32)
    return a


def speech_clips(speech, limit=30 * RATE):
    """VAD speech spans -> [start, end, ...] in seconds of the concatenated speech, merged into <=30 s chunks."""
    clips, t = [], 0
    for c in speech:
        n = c["end"] - c["start"]
        if clips and t + n - clips[-2] <= limit:
            clips[-1] = t + n
        else:
            clips += [t, t + n]
        t += n
    return [x / RATE for x in clips]


def op_transcribe(req):
    model = state["model"]
    if model is None:
        raise Fail("NOT_LOADED", "model not loaded")
    audio = decode_wav(req.get("wav_b64") or "")
    duration = audio.size / RATE
    t0 = time.perf_counter()
    kw = {"language": req.get("language") or None, "initial_prompt": req.get("initial_prompt") or None}
    if state["device"] == "cpu":
        # CPU: VAD speech in chunks of up to 30 s, one window each, without timestamps (avoids hallucinated extra
        # windows and temperature fallbacks measured with the small model in the Ditto project).
        from faster_whisper.vad import VadOptions, get_speech_timestamps

        speech = get_speech_timestamps(audio, VadOptions(max_speech_duration_s=30))
        if not speech:
            return {"text": "", "language": kw["language"], "duration_s": duration, "transcribe_ms": 0,
                    "device": "cpu", "no_speech": True}
        audio = np.concatenate([audio[c["start"]:c["end"]] for c in speech])
        kw.update(without_timestamps=True, clip_timestamps=speech_clips(speech))
    else:
        kw["vad_filter"] = True
    segs, info = model.transcribe(audio, **kw)
    text = " ".join(s.text.strip() for s in segs).strip()
    return {
        "text": text,
        "language": info.language,
        "duration_s": round(duration, 3),
        "transcribe_ms": round((time.perf_counter() - t0) * 1000),
        "device": state["device"],
        "no_speech": not text,
    }


OPS = {"hello": op_hello, "load": op_load, "transcribe": op_transcribe, "unload": op_unload}


def main():
    log("ready", sys.version.split()[0])
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id")
            op = req.get("op")
            if op == "shutdown":
                reply({"id": rid, "ok": True})
                return
            fn = OPS.get(op)
            if fn is None:
                raise Fail("BAD_REQUEST", f"unknown op {op!r}")
            reply({"id": rid, "ok": True, **fn(req)})
        except Fail as e:
            reply({"id": rid, "ok": False, "code": e.code, "error": str(e)})
        except Exception as e:
            log(traceback.format_exc())
            reply({"id": rid, "ok": False, "code": "SIDECAR_ERROR", "error": f"{type(e).__name__}: {e}"})


if __name__ == "__main__":
    main()
