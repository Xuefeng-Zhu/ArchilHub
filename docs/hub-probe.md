# ArchilHub API probe

> Historical probe. The ref-only disk fallback below was superseded by checkpoints and writable branches. Temporary public forks still use separate Git refs.

The patched `disk` 1.20 SDK exposes hosted Git through `new Archil().git`.
The environment lacked `ARCHIL_GIT_URL`. The SDK returned `not_configured`,
and substituting the generic API host did not provide access to a Git gateway.

Creating an `hf-` disk, writing and reading an object, redeeming an Archil
signed URL (HTTP 200), and running Git 2.39.5 in serverless execution all
succeeded. Without a configured Git gateway, ArchilHub stores real Git in a
bare repository on Archil storage and creates forks as independent Git refs
sharing immutable Git objects. The hosted backend uses Archil's Git fork API.

At probe time the account listed five running sandboxes and one stopped
sandbox. The probe only counted them.
