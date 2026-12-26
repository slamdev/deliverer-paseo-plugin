# Probe: what a plugin update does to an agent that is working

Throwaway, never merged. For [Updating the plugin during a run](https://github.com/slamdev/deliverer-paseo-plugin/issues/65).
Paseo `0.22.5-nightly.20261225.1` and the fake agent, in a throwaway Paseo. No real Claude, no app opened.

A small plugin was installed from a local Git repository in three versions. `probe-plugin.server.ts.txt` is version 2.
Version 1 has a tool that takes `spec`, version 2 also needs `title`, and version 3 throws in its server entry.

| Case | Seen |
| --- | --- |
| update from 1 to 2 while an agent is in a turn | the turn goes on; the update took under a second |
| that agent lists its tools later in the same turn | the new description and fields |
| it calls the tool with the old fields | `Invalid arguments for tool up_report: title: Invalid input: expected string, received undefined` |
| it calls again with the new fields | accepted by version 2 |
| update to 3, which throws `A run is in progress` | the update reports that text as its error, and version 2 runs again |
| back with `--ref v1` | version 1 runs, in the same data folder, and takes the old fields again |

`log.txt` is what the versions wrote to `server.dataDir`, which all of them share.
