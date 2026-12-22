import type { RouteObject } from 'react-router';
import { OnboardingPage } from './OnboardingPage';

/** Routes of this folder, under the shell. Only this folder edits this file. */
export const onboardingRoutes: RouteObject[] = [{ path: 'primeiros-passos', element: <OnboardingPage /> }];
