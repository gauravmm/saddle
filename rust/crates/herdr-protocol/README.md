# herdr-protocol

MIT-licensed, transport-independent Herdr Core (`hc`) generation 1 protocol
library. Includes typed control APIs, framing, bounded routing and event
reduction, shared desktop document edits, and backend-neutral projections.
No SSH, sockets, Tokio runtime, UniFFI, mobile dependencies, or process/global state.

```toml
[dependencies]
herdr-protocol = "0.3.0"
```

## Herdr Core

- `hc::generated` contains all 32 methods from the pinned OpenRPC schema.
  `node scripts/generate-hc.cjs --check` verifies the checked-in models.
- `hc::session::Session` negotiates JSONL hello then nine-byte frames, correlates
  concurrent RPCs, bounds channels and pre-reply output, and detaches cancelled
  attachments. It emits bytes and actions for a caller-owned transport.
- `take_channel` delivers bounded output; `consumed` grants credit only after the
  consumer accepts those bytes. Each viewer needs an independent consumer.
- `hc::events` reduces terminal events and missed-event snapshots. Reported OSC
  status is authoritative; unreported terminals remain Unknown.
- `hc::client::Client` implements shared control semantics over the injected
  `Transport` trait. Raw input uses DATA on an attachment; `terminal.send` is a
  submitted prompt. Ambiguous mutations are never automatically replayed.
- `hc::documents` and `hc::edits` preserve unknown JSON and mod nodes, perform CAS
  writes, and rebase only confirmed conflicts. `projection::View` holds private
  client focus and zoom. Missing desktop documents produce terminal-only views.
- `hc::attention` shares viewed-turn, unread, and pinned state between clients.
  `hc::hierarchy` groups delegated child agents while preserving terminal
  navigation targets and stable ordering.

Use an SSH direct-streamlocal channel to the discovered core Unix socket where
available. `hc connect` carries the same bytes over an SSH exec channel when
direct socket forwarding is unavailable. Endpoint helpers honor session/socket
overrides and the running core's lock file, without duplicating TOML parsing.

The maintained upstream-client audit, exact source pins, wire exceptions and
update procedure are in [UPSTREAM.md](UPSTREAM.md). Adapted Apache-2.0 portions
retain [NOTICE](NOTICE) and [LICENSE-APACHE](LICENSE-APACHE); our additions use MIT.

## License

MIT. Third-party dependencies retain their own license and copyright notices.
