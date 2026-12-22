# Security policy

## Supported versions

Security fixes are released for the latest minor version.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report them privately through GitHub: open the
[Security tab](https://github.com/onebesky/redacto/security/advisories/new) of this
repository and choose "Report a vulnerability". Include what you found, how to
reproduce it and the version you tested.

You can expect an acknowledgement within a few days. Once a fix is available it
is released and credited to you in the advisory, unless you prefer otherwise.

## What counts

Examples of issues we treat as vulnerabilities:

- Input that makes a built-in detector run in super-linear time (ReDoS).
- A way for a fake value to reveal information about the value it replaced.
- `restore` producing original values that the given map should not yield, or
  writing them somewhere unexpected.
- Prototype pollution or code execution through a crafted input or map.

A built-in detector missing a piece of sensitive data is a limitation rather
than a vulnerability; the README describes what is and is not detected. Missed
detections of formats that are documented as supported are bugs, and reports
are welcome as regular issues, with synthetic data only.
