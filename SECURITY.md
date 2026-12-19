# Security policy

## Supported versions

Only the latest release on npm (`@irshad.io/figma-local-mcp`) gets security fixes.

## Reporting a vulnerability

Report it privately through GitHub: [open a security advisory](https://github.com/irshadio/figmcp/security/advisories/new).
Please don't open a public issue. You'll get a reply within a few days, and credit in the changelog when the fix ships, if you want it.

## Scope

figmcp is a local MCP server. Its MCP interface is stdio only: the client that starts it is the only caller, and it runs as the same user.
The plugin bridge listens on 127.0.0.1, refuses other Host headers and web page origins, and needs a pairing code for the plugin and a secret for calls between server instances.

Tools that take a file path (`import_design_export`, `place_image`, `verify_code`, `save_design_export`) are meant to work with files the
user's agent chooses, so a path outside the project is not a vulnerability by itself. Reading or running files of a kind a tool does not
need, quoting file contents in errors, or anything reachable from the network or from a web page is.
