# macOS is built only for releases and on demand

The hosted macOS runners often never start a job. Pull requests stayed blocked and a release waited for more than an hour. macOS is therefore built only for a version tag or on demand, in parallel with the other systems, and only the last publishing step waits for it (#131, #182, #195, #218).

## Considered Options

- **Build on each pull request, or after each merge**: we did both and dropped them, because the checks stayed queued or red for no reason.
- **Publish without macOS and add it later**: we did this for a short time. A published release cannot be changed, so the disk image had to live in another repository.

## Consequences

An error that only affects macOS is found during the release. It stops the release, and nothing is published.

When no runner takes the macOS job, the release asks `retry-macos.yml` for another attempt, up to 30 times. A build that ran and failed is not retried, and neither is a release that someone cancelled: GitHub ends a run without a runner as failed, not as cancelled.
