// What the fake agent does on each turn of the proof.
export default async function scenario({ model, prompt, signal, tools, callTool, say }) {
  if (prompt.includes("CRASH")) throw new Error("scripted crash");
  if (prompt.includes("HANG")) {
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  }
  if (prompt.includes("BE THE CHILD")) {
    await callTool("report_result", { artifact: `child on ${model}` });
    return say("child done");
  }
  if (prompt.includes("AFTER RESTART")) {
    await callTool("report_result", { artifact: "after restart" });
    return say("still here");
  }
  const child = await callTool("create_agent", {
    title: "Proof child",
    provider: prompt.match(/provider=(\S+)/)[1],
    initialPrompt: "BE THE CHILD",
    subscribe: false,
  });
  const invalid = await callTool("report_result", { artifact: 42 });
  await callTool("report_result", {
    artifact: JSON.stringify({ child: child.structuredContent, invalidRejected: invalid.isError, tools: tools.length }),
  });
  await say("parent done");
}
