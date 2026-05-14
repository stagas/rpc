import { Deferred } from '@stagas/deferred'
import { Getter } from '@stagas/getter'

type Ctor<T extends object = any> = { new(...args: any[]): T }

const defaultTransferables: Ctor[] = [
  typeof OffscreenCanvas !== 'undefined' ? OffscreenCanvas : void 0,
  typeof MessagePort !== 'undefined' ? MessagePort : void 0,
].filter(Boolean) as Ctor[]

interface PortLike {
  onmessage: ((ev: MessageEvent) => any) | null
  onmessageerror: ((ev: MessageEvent) => any) | null
  postMessage(message: any, transfer: Transferable[]): void
  postMessage(message: any, options?: StructuredSerializeOptions): void
}

export type Rpc = (method: string, ...args: any[]) => any

export const rpc = <TRemote extends object>(
  port: PortLike,
  api: Record<string, any> = {},
  transferables: Ctor[] = defaultTransferables,
) => {
  const xfer = (args: any[], transferables: Ctor[]) =>
    args.reduce((p, n) => {
      if (typeof n === 'object') {
        if (transferables.some(ctor => n instanceof ctor)) {
          p.push(n)
        }
        else {
          for (const key in n) {
            if (
              n[key]
              && transferables.some(ctor => n[key] instanceof ctor)
            ) {
              p.push(n[key])
            }
          }
        }
      }
      return p
    }, [] as Transferable[])

  let callbackId = 0

  const calls = new Map<number, Deferred<any>>()

  port.onmessage = async ({ data }) => {
    const { cid } = data

    if (data.method) {
      let result: any
      try {
        if (!(data.method in api)) {
          throw new TypeError(
            `Method "${data.method}" does not exist in RPC API.`,
          )
        }

        if (typeof api[data.method] !== 'function') {
          throw new TypeError(
            `Property "${data.method}" exists in RPC but is not type function, instead it is type: "${typeof api[
              data.method
            ]}"`,
          )
        }

        result = await api[data.method](...data.args)

        port.postMessage(
          { cid, result },
          xfer([result], transferables),
        )
      }
      catch (error) {
        port.postMessage({ cid, error })
      }
    }
    else {
      if (!calls.has(cid)) {
        console.log(cid, calls.size, Object.keys(data.result))
        throw new ReferenceError('Callback id not found: ' + cid)
      }

      const { resolve, reject } = calls.get(cid)!
      calls.delete(data.cid)

      if (data.error) reject(data.error)
      else resolve(data.result)
    }
  }

  const call = (method: string, ...args: any[]) => {
    const cid = ++callbackId

    const deferred = Deferred()

    calls.set(cid, deferred)

    try {
      port.postMessage(
        { method, args, cid },
        xfer(args, transferables),
      )
    }
    catch (error) {
      console.error(`Rpc call failed: "${method}"`, args.map(x => x.constructor.name + ': ' + x.toString()), error)
    }

    return deferred.promise
  }

  const getter = Getter(key => key === 'then' ? undefined : call.bind(null, key), call) as unknown as Rpc & TRemote

  return getter
}
