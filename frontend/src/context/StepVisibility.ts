import { createContext } from 'react';

export const StepVisibility = createContext<{
  hidden: Set<number>;
  toggle: (index: number) => void;
} | null>(null);
