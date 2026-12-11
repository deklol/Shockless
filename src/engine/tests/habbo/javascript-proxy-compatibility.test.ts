import { describe, expect, it } from "vitest";
import { Runtime, ScriptRef, type GeneratedScriptModule } from "../../src/director/Runtime";
import { LINGO_VOID } from "../../src/director/values";
import { installJavaScriptProxyCompatibility, JavaScriptProxy } from "../../src/habbo/javaScriptProxyCompatibility";

// v13's hh_shared JavaScriptProxy decompiles to empty handlers.
const javaScriptProxyModule: GeneratedScriptModule = {
  scriptName: "JavaScriptProxy",
  scriptType: "parent",
  scriptProperties: [],
  scriptGlobals: [],
  handlers: {
    newjavascriptproxy: () => LINGO_VOID,
    javascriptproxy: () => LINGO_VOID,
    _call: () => LINGO_VOID,
  },
};

describe("JavaScriptProxy compatibility", () => {
  it("gives the Statistics Broker a proxy whose calls are reported, not evaluated", () => {
    const put: string[] = [];
    const runtime = new Runtime({ put: (text) => put.push(text) });
    installJavaScriptProxyCompatibility(runtime);

    const proxy = runtime.callMethod(new ScriptRef(javaScriptProxyModule), "newJavaScriptProxy", []);
    expect(proxy).toBeInstanceOf(JavaScriptProxy);
    expect(runtime.callMethod(proxy, "call", ["ClientMessageHandler.call('customjs', 'x')"])).toBe(LINGO_VOID);
    expect(put).toEqual(['"JavaScriptProxy.call: ClientMessageHandler.call(\'customjs\', \'x\')"']);
  });
});
