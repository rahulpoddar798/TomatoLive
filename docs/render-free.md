# Render Free deployment

This runbook covers the earlier Render sandbox. The [current hosted API](../README.md#hosted-api) runs on Railway. Applying [render.yaml](../render.yaml) creates resources and can start a deployment. A local schema check never applies it.

## Before approving a release

1. Run `npm run check` using a local development database and both [Docker rehearsals](development.md#local-deployment-rehearsal). Review the release diff and exclude personal files and secrets. Publish only with approval. Require green GitHub Actions for the exact commit on `main`. The workflow tests the app and Blueprint policy. It does not deploy.
2. Check the target workspace's [Free limits](https://render.com/docs/free) and billing before **any** provisioning. Require zero out-of-pocket cost. Check shared hours, bandwidth, pipeline minutes, existing services, payment method and overage behavior. Free compute alone does not cap bandwidth charges. If overages could be billed, eligibility is unclear or a paid option is required, stop. Leave unrelated services and billing unchanged.
3. Confirm the test window and region. The proposed region is Singapore for both resources. Review the plan for exactly one new Free Docker web service and one new Free Postgres 17 database. Check names for collisions and confirm PostGIS support. Reject replacements, disks, extra services, preview environments and paid plans. Database region and major version are creation-time choices.
4. Get separate approval for connecting the repository, creating the resources and deploying. Treat the first Blueprint application as a deployment. Disable automatic Blueprint sync when linking. The service's `autoDeployTrigger: 'off'` disables Git-triggered deploys independently of Blueprint sync. Review future changes and the selected commit before every manual sync or deployment.

## Configuration

| Setting                           | Sandbox settings                                                                                                                                                                                                      |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                    | Render supplies the direct private connection string. The empty database IP allow list disables external access. Keep both resources in the same workspace and region. Tracking requires a persistent LISTEN session. |
| `JWT_SECRET`                      | Supply a new random 32-byte secret as 64 hexadecimal characters privately during initial creation. Keep the same value across restarts. Render's generated base64 value does not match this format.                   |
| `PAYMENT_WEBHOOK_SECRET`          | Set a dedicated mock provider secret privately. Never reuse real payment credentials.                                                                                                                                 |
| `ENABLE_EVAL`                     | True here to expose the required test hook. It issues actor tokens. Never attach this service to real customer data.                                                                                                  |
| `ENABLE_BATCHING`, `ENABLE_SURGE` | Both false for the baseline configuration. Test optional behavior separately after approval. Actor and IP limits stay active.                                                                                         |
| `GEMINI_API_KEY`                  | Omitted by default. Support uses the grounded local fallback. Live model verification needs separate authorization and confirmed free quota. Supply a key privately only after that check.                            |
| `PORT`                            | Provided by Render. The API binds all interfaces. The rehearsal uses 10000.                                                                                                                                           |

Use the Dashboard prompts for `sync: false` on first creation. Later syncs ignore those entries. Keep credentials out of Git, build arguments, logs and support transcripts. See [Blueprint variable handling](https://render.com/docs/blueprint-spec#setting-environment-variables).

## Startup and recovery

The Docker build compiles the app without a database. The standard image command and Compose setup still support a separate worker. The Blueprint runs `node dist/render.js` on each start because Free web services lack a pre-deploy command.

1. The migration child obtains the existing PostgreSQL advisory lock, applies any pending migrations including PostGIS, and closes its session. A failure stops startup. Check credentials, direct connectivity, extension permissions and migration compatibility before retrying.
2. The worker checks the queue before the supervisor launches the API. It waits until HTTP is listening before consuming jobs so new offers do not time out during API startup. The entire startup deadline is two minutes. HTTP readiness at `/health/ready` checks the database and PostGIS. Confirm actual dispatch with a paid order as well.
3. Either long-running child exiting unexpectedly stops its sibling and fails the container. On shutdown the supervisor sends SIGTERM and allows 20 seconds before forcing remaining children to exit. After a restart, committed jobs persist and worker repair runs. SSE clients must reconnect and read the current snapshot.

## Hosted checks after approval

- Confirm the commit, HTTPS, both health endpoints, `/docs` and `/docs-json`. Confirm worker readiness without exposing environment values.
- Create synthetic test accounts. Check JWT ownership, idempotent order creation, signed payment and replay protection, READY dispatch, one valid offer and acceptance. Confirm pickup, movement, changing ETA, delivery and terminal location privacy through the public SSE connection.
- Verify grounded support against the same order. Record whether the response used fallback or Gemini. Verify IP-based limits behind the proxy before relying on them for client isolation. The API currently uses the socket peer address. Multiple clients can share a bucket.
- With approval, test restart recovery and cold start. Require one assignment per order and no capacity violations. Agree on a traffic budget before a hosted simulation. Retain sanitized request IDs, timings and statuses for errors, including any recurrence of intermittent HTTP 500s from local load tests.

## Availability and rollback

Free web services can sleep after 15 minutes without inbound traffic. During sleep, dispatch retries and expiry processing pause. Wake-up can take about a minute. A deadline can pass during that pause and acceptance must still reject a late offer. The workspace shares 750 Free instance hours per month. No continuous dispatch or performance guarantee is implied.

Free Postgres has 1 GB of storage, expires 30 days after creation and has no managed backups. Schedule tests within the lifetime of the database. Record creation and expiry dates at rollout. Stop before an upgrade or charge. Obtain approval to remove only the sandbox resources and retire sandbox credentials when testing ends.

If verification fails, pause traffic and further releases. Check the migration ledger and identify the last compatible image and configuration. With approval, redeploy that revision only if it can run against the current schema and supports the same startup command. Code rollback does not undo migrations. If no revision is compatible, stop and review a forward fix. Never reset or recreate the database automatically.
