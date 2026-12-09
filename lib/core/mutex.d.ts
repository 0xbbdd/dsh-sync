export interface Mutex {
    tryAcquire(owner: string): (() => void) | null;
    holder(): string | null;
    run<T>(owner: string, task: () => Promise<T>): Promise<T>;
}
export declare function createMutex(): Mutex;
