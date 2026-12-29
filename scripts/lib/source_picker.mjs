import {until} from "./spike_browser.mjs";

// Attach the modal's temporary file input so CDP and BiDi can select a file.
export async function pickSourceFile(tab, path) {
  const browser = tab.browser;
  await browser.click(tab, "select-source");
  await browser.evaluate(tab, `(() => {
    const original = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function() {
      if (this.type !== "file") return original.call(this);
      HTMLInputElement.prototype.click = original;
      this.id = "test-source-input";
      this.hidden = true;
      document.body.append(this);
    };
  })()`);
  await browser.click(tab, "choose-source");
  await until(() => browser.evaluate(tab, "!!document.getElementById('test-source-input')"), "source file input", 5000);
  if (browser.kind === "firefox") {
    const node = await browser.send("script.evaluate", {
      target: {context: tab.context},
      expression: "document.getElementById('test-source-input')",
      awaitPromise: false,
    });
    await browser.send("input.setFiles", {
      context: tab.context, element: {sharedId: node.result.sharedId}, files: [path],
    });
  } else {
    const {root} = await browser.send("DOM.getDocument", {}, tab.session);
    const {nodeId} = await browser.send("DOM.querySelector", {
      nodeId: root.nodeId, selector: "#test-source-input",
    }, tab.session);
    await browser.send("DOM.setFileInputFiles", {nodeId, files: [path]}, tab.session);
  }
  await browser.evaluate(tab, "document.getElementById('test-source-input').remove()");
  await until(() => browser.evaluate(tab, "document.getElementById('source-filename').value"), "selected source");
}

export async function selectSourceFile(tab, path) {
  await pickSourceFile(tab, path);
  await tab.browser.click(tab, "switch-video-submit");
}
