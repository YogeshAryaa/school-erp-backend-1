// Type-check-only shims: the real packages are installed by `npm install` on the developer machine.
// They let `npm run typecheck` validate our own code without the native dependencies present here.
declare const process: { env: Record<string, string | undefined> };
declare const require: (id: string) => any;
declare const __DEV__: boolean;
declare module 'react-native';
declare module '@expo/vector-icons';
declare module '@react-navigation/native';
declare module '@react-navigation/native-stack';
declare module '@react-navigation/bottom-tabs';
declare module 'react-native-safe-area-context';
declare module 'react-native-screens';
declare module 'expo-secure-store';
declare module 'expo-status-bar';
declare module 'expo-web-browser';
declare module 'expo-document-picker';
declare module 'expo-sharing';
declare module 'expo-file-system';
declare module 'expo-file-system/legacy';
declare module 'node:test';
declare module 'node:assert/strict';
declare module 'node:fs';
declare module 'node:path';
declare module 'node:url';
declare namespace JSX {
  interface Element {}
  interface ElementClass {}
  interface IntrinsicElements { [name: string]: any }
  interface IntrinsicAttributes { key?: any }
}
declare module 'react/jsx-runtime' {
  export const jsx: any; export const jsxs: any; export const Fragment: any;
}
declare module 'react' {
  export type ReactNode = any;
  export type ComponentType<P = any> = (props: P) => any;
  export type ReactElement = any;
  export function useState<S>(initial: S | (() => S)): [S, (v: S | ((p: S) => S)) => void];
  export function useEffect(fn: () => void | (() => void), deps?: any[]): void;
  export function useLayoutEffect(fn: () => void | (() => void), deps?: any[]): void;
  export function useMemo<T>(fn: () => T, deps: any[]): T;
  export function useCallback<T extends (...a: any[]) => any>(fn: T, deps: any[]): T;
  export function useRef<T = any>(initial?: T): { current: T };
  export function useContext<T>(ctx: Context<T>): T;
  export function createContext<T>(def: T): Context<T>;
  export interface Context<T> { Provider: any; Consumer: any; _t?: T }
  export function memo<T>(c: T): T;
  export const Fragment: any;
  namespace React {
    type ReactNode = any;
    type ComponentType<P = any> = (props: P) => any;
    type ReactElement = any;
  }
  const React: { createElement: any; Fragment: any };
  export default React;
}
declare const __dirname: string;
