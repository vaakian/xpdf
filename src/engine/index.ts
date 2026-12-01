import { AnnotationEngine } from './annotations';

/** The full synchronous engine. Feature modules extend the chain. */
export class PdfiumEngine extends AnnotationEngine {}

type Fn = (...args: any[]) => any;
type MethodKeys<T> = { [K in keyof T]: T[K] extends Fn ? K : never }[keyof T];

/** Async view of the engine: every public method returns a Promise. Used for both local and worker backends. */
export type AsyncEngine = {
  [K in MethodKeys<PdfiumEngine>]: PdfiumEngine[K] extends (...a: infer A) => infer R ? (...a: A) => Promise<Awaited<R>> : never;
};

/** Wrap a local engine so it exposes the same async surface as a worker-backed engine. */
export function asyncEngine(engine: PdfiumEngine): AsyncEngine {
  return new Proxy({} as AsyncEngine, {
    get(_t, prop: string) {
      const fn = (engine as any)[prop];
      if (typeof fn !== 'function') return undefined;
      return (...args: unknown[]) => {
        try {
          return Promise.resolve(fn.apply(engine, args));
        } catch (e) {
          return Promise.reject(e);
        }
      };
    },
  });
}
