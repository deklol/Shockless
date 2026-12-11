import * as ops from "@director/ops";
import { ScriptRef, type Runtime } from "@director/Runtime";
import { LINGO_VOID, type LingoObjectLike, type LingoValue } from "@director/values";

const installedRuntimes = new WeakSet<Runtime>();

/** What `script("JavaScriptProxy").newJavaScriptProxy()` returns. */
export class JavaScriptProxy implements LingoObjectLike {
  readonly lingoType = "javaScriptProxy";

  lingoToString(): string {
    return "<JavaScriptProxy>";
  }
}

/**
 * v13's JavaScriptProxy (hh_shared) hands strings of JavaScript to the
 * browser page around the Shockwave plugin; the Statistics Broker
 * Javascript Class sends tracking calls through it (server message 166).
 * The script's bytecode doesn't decompile (opcode 26), so its handlers are
 * empty and the broker failed to construct.
 *
 * Here the proxy only reports the call (put output). It never evaluates the
 * string: the text comes from the server.
 */
export function installJavaScriptProxyCompatibility(runtime: Runtime): void {
  if (installedRuntimes.has(runtime)) return;
  installedRuntimes.add(runtime);

  const originalCallMethod = runtime.callMethod.bind(runtime);
  runtime.callMethod = (receiver: LingoValue, method: string, args: LingoValue[]): LingoValue => {
    const name = method.toLowerCase();
    if (
      receiver instanceof ScriptRef &&
      receiver.module.scriptName === "JavaScriptProxy" &&
      name === "newjavascriptproxy"
    ) {
      return new JavaScriptProxy();
    }
    if (receiver instanceof JavaScriptProxy) {
      if (name === "call") {
        runtime.put([`JavaScriptProxy.call: ${ops.stringOf(args[0] ?? LINGO_VOID)}`]);
      }
      return LINGO_VOID;
    }
    return originalCallMethod(receiver, method, args);
  };
}
