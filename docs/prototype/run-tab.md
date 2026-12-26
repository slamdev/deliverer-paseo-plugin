# Prototype: the Run tab

Throwaway, for the ticket [The Run tab](https://github.com/slamdev/deliverer-paseo-plugin/issues/55), which holds the
decision. Never merged. Ran on Paseo 0.22.4 in headless Chrome, with the fake agent and made-up work, and once with a
real Claude. It builds on the branch `prototype/asking-questions`.

## Try it

```sh
npm ci
node dev/paseo.ts up --with fake
node dev/paseo.ts cli workspace create --isolation local --path . --title "Newsletter sign-up"
```

A workspace of that name fills the throwaway with made-up runs. Open one and press "Deliverer" in the header. The bar at
the bottom switches the layouts. **B was chosen.** To start a run, type `/deliver simple <work>` in a chat of "Newsletter
sign-up". `/deliver complex` is refused the first time, on purpose. A work text with `[claude]` in it starts a real
Claude, if the throwaway has one.

| What                                               | Picture                                                                |
| -------------------------------------------------- | ---------------------------------------------------------------------- |
| B, the outline: many child agents, several tickets | [chosen](run-tab/chosen.png)                                           |
| B with a question sheet, wide                      | [tickets](run-tab/wide-tickets.png)                                    |
| From `/deliver` to the third stage on a phone      | [path](run-tab/phone-path.png)                                         |
| Refused starts                                     | [refused](run-tab/refused.png)                                         |
| A, B and C side by side                            | [wide](run-tab/variants-wide.png), [phone](run-tab/variants-phone.png) |

The code is in `client/`, `server/` and `shared/prototype-run`. `dev/prototype-path.ts` types `/deliver` and follows the
run.
