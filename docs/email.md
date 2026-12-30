# Production account email (Resend)

Production uses the native `Swoosh.Adapters.Resend` adapter and existing Req API
client. Confirmation, password recovery and password change notifications use
`{"Review Project", "noreply@whatgrabsme.org"}` in `config/config.exs`.

Confirmation links expire after 24 hours and require the registration password.
Recovery links expire after 30 minutes. Submitting a new password verifies
the address, invalidates all sessions and outstanding links, and returns the
user to login. Both flows limit issuance to three messages per address and
purpose per rolling hour. Login by email link has been retired. Previously
issued login links lead to password setup without authenticating the user.

## Required runtime variable

`RESEND_API_KEY` must be a nonblank Resend API key authorized to send from
`whatgrabsme.org`. It is required in every production release, including staging
and release migration commands. A missing or blank key stops boot with a
configuration error rather than silently using local mail storage. The sender is
application configuration, not an environment variable.

## Owner setup prerequisite

1. Add `whatgrabsme.org` in the Resend dashboard, publish the requested DNS
   records, and wait for verification before attempting real delivery. Domain
   verification is a prerequisite, not something established by this repository
   change or its tests.
2. Create a sending API key in Resend, preferably restricted to that domain. Keep
   the key out of Git, images, browser code, logs, and deployment documentation.
3. Supply `RESEND_API_KEY` through Fly's secrets mechanism for the intended app
   before the next release/release migration. Apply to staging and production
   separately. No credentials are included in this repo.
4. Deploy through the normal deployment process. Any real delivery verification
   must be owner-authorized and use a controlled recipient; automated tests do
   not contact Resend. Rotate the Fly secret when rotating the Resend key.

Development continues to use `Swoosh.Adapters.Local` and `/dev/mailbox`; tests use
`Swoosh.Adapters.Test` with the HTTP client disabled. Both use the same configured
sender without requiring the production API key. A verified domain does not
guarantee inbox placement; check Resend delivery logs and the domain's email
authentication configuration when investigating delivery failures.
