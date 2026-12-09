


export interface Mutex {
  
  tryAcquire(owner: string): (() => void) | null
  
  holder(): string | null
  
  run<T>(owner: string, task: () => Promise<T>): Promise<T>
}


export function createMutex(): Mutex {
  let current: string | null = null
  let queue: Array<() => void> = []

  const acquire = (owner: string): Promise<() => void> => {
    if (current === null) {
      current = owner
      return Promise.resolve(releaseFor(owner))
    }
    return new Promise(resolve => {
      queue.push(() => resolve(releaseFor(owner)))
    })
  }

  const releaseFor = (owner: string): (() => void) => {
    let released = false
    return () => {
      if (released) return
      released = true
      if (current !== owner) return
      current = null
      const next = queue.shift()
      if (next !== undefined) next()
    }
  }

  return {
    tryAcquire(owner) {
      if (current !== null) return null
      current = owner
      return releaseFor(owner)
    },
    holder() {
      return current
    },
    async run(owner, task) {
      const release = await acquire(owner)
      try {
        return await task()
      } finally {
        release()
      }
    },
  }
}
