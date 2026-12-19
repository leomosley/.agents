---
name: wake-mosly
description: >
  Wake, sleep, shut down or restart the Windows PC "mosly" through the devbox.
  Use when the user asks to turn the PC on or off, wake it, or invokes /wake-mosly.
---

The devbox (Ubuntu, same LAN as mosly) has two commands in `~/.local/bin`. Run
them on the devbox: directly if you are on it, otherwise through the linked T3
environment "devbox" or `ssh devbox` over Tailscale.

- `pc-on`: sends a magic packet and waits (up to 90s) until mosly answers.
- `pc-off [sleep|shutdown|restart]`: defaults to `sleep`.

Prefer `sleep` over `shutdown`. Waking from a full shutdown also needs the
ASRock BIOS option "PCIE Devices Power On" enabled and "Deep Sleep" disabled.
Only use `shutdown` once the user confirms that is set.

Details: MAC `9c:6b:00:9f:40:0b`, LAN `10.206.1.181`, Tailscale `100.116.71.7`.
`pc-off` uses SSH (`ssh mosly`, key auth, firewall allows only the devbox).
