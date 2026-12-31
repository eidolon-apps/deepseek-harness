---
kind: upgrade-guide
description: "Eidolon Infra requires an SDK origin and a fresh login for local loopback addresses."
---

# Eidolon Infra SDK addresses and local logins

English | [中文](guide.zh.md)

## Change

The optional Eidolon Infra plugin accepts an SDK origin with an optional port and trailing slash. Older configurations could contain a path, credentials, query or fragment. The plugin now rejects these addresses. It also separates HTTP and HTTPS logins on loopback hosts. Previous local login files remain on disk.

## Migration

1. If you override `eidolon-infra.config.serverUrl` in `cordis.patch.yml` or a launch patch, use the SDK origin, such as `https://api.example.org:52308`. Only loopback addresses may use HTTP.
2. In **Plugins → Eidolon Infra**, check the server address and select **Test connection**. For a loopback site, sign in again. Revoke any unused login in the original site's console.
3. Verify that the account card shows the intended workspace. Automatic compute remains off until you enable it.
