import { memo, useMemo, type ReactNode } from 'react';
import { ArrowUpRightIcon } from '@/components/icons';
import { cn } from '@/lib/utils';
import { externalLinkProps } from './links';
import { markdown, type Token } from './markdown-parse';

function Inline({ tokens }: { tokens: Token[] }) {
  return tokens.map((tk, i): ReactNode => {
    switch (tk.kind) {
      case 'bold':
        return (
          <strong key={i} className="font-semibold text-foreground">
            {tk.text}
          </strong>
        );
      case 'code':
        return (
          <code key={i} className="rounded-sm bg-muted px-1 py-px font-mono text-[0.8125rem]">
            {tk.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={i}
            {...externalLinkProps(tk.url!)}
            className="text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          >
            {tk.text}
            <ArrowUpRightIcon aria-hidden className="ml-px inline size-3 align-[-1px]" />
          </a>
        );
      default:
        return <span key={i}>{tk.text}</span>;
    }
  });
}

/** The model's answer as text, tables and lists. Nothing from the text becomes HTML (see markdown.ts). */
export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => markdown(text), [text]);
  return (
    <div className={cn('flex min-w-0 flex-col gap-2 text-sm leading-relaxed [overflow-wrap:anywhere] select-text', className)}>
      {blocks.map((b, i) => {
        switch (b.kind) {
          case 'pre':
            return (
              <pre key={i} className="overflow-x-auto rounded-md border bg-muted/50 p-2.5 font-mono text-xs leading-normal">
                <code>{b.text}</code>
              </pre>
            );
          case 'table':
            return (
              <div key={i} className="overflow-x-auto rounded-md border">
                <table className="w-full text-[0.8125rem] tabular-nums [overflow-wrap:normal]">
                  <thead className="bg-muted/50">
                    <tr>
                      {b.head.map((c, j) => (
                        <th key={j} className="border-b px-2 py-1.5 text-right font-medium first:text-left">
                          <Inline tokens={c} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((row, r) => (
                      <tr key={r} className="border-b last:border-0">
                        {row.map((c, j) => (
                          <td key={j} className="px-2 py-1.5 text-right first:text-left">
                            <Inline tokens={c} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'ol':
          case 'ul': {
            const List = b.kind;
            return (
              <List key={i} className={cn('flex flex-col gap-1 pl-5', b.kind === 'ol' ? 'list-decimal' : 'list-disc')}>
                {b.items.map((item, j) => (
                  <li key={j} className="pl-0.5 marker:text-subtle-foreground">
                    <Inline tokens={item} />
                  </li>
                ))}
              </List>
            );
          }
          case 'heading':
            return (
              <p key={i} className="mt-1 font-semibold text-foreground">
                <Inline tokens={b.tokens} />
              </p>
            );
          default:
            return (
              <p key={i}>
                <Inline tokens={b.tokens} />
              </p>
            );
        }
      })}
    </div>
  );
});
