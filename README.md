# Beige Backend

The Express API uses MongoDB and runs independently of the storefront and admin panel.

## Run locally

1. Install dependencies with `npm ci --legacy-peer-deps`.
2. Supply the variables listed in `config/environment.js` through a local `.env` file or the process environment. Use a development MongoDB replica set or Atlas database and test credentials for external services. Checkout uses a transaction to record payment and allocate stock together.
3. Run `npm start` to start the API or `npm run dev` to restart it automatically when files change.
4. Start the storefront and admin panel from their own repositories. Set their API URLs to the backend, and include their origins in the backend's `FRONTEND_URL` and `ADMIN_URL` settings.

The backend also serves a built storefront if one is available. With the storefront checkout at `../Beige`, run `npm run build:client`. Set `STOREFRONT_BUILD_DIR` to use a different build directory.

For AI analysis, run Ollama with the model set in `OLLAMA_MODEL` (default `qwen3-vl:2b-instruct`). `OLLAMA_URL` defaults to `http://localhost:11434`.

## Staff sign-in

New and existing staff set up a time-based authenticator on their next sign-in. The API uses the configured SMTP service to send an enrollment code. After confirming the authenticator, staff receive one-time recovery codes. Existing admin sessions need a fresh sign-in after this change.


## Google sign-in

Set `GOOGLE_CLIENT_ID` on the backend to enable Google's sign-in button on the storefront. Authorize the storefront's origin in the Google web client configuration. The backend verifies the credential and consumes a short-lived sign-in challenge before creating a Beige session.

Opted-in AI scan photos require `AI_PORTRAIT_KEY`, a private 32-byte encryption key encoded as 64 hexadecimal characters. Keep the same key across application instances. Without it the storefront does not offer photo retention. Photo expiry is enforced when a photo is opened, and the scheduled job removes expired encrypted photos from stored scans.

Set `AI_CONFIG_REDIS_URL` to cache public AI concerns, questions and published look data across backend instances. Use a distinct `AI_CONFIG_CACHE_PREFIX` for each storefront that shares the same Redis database. Admin edits invalidate cached lists. Module availability and retention settings are read directly from MongoDB.

The SkinAI text advisor uses Ollama by default. `OLLAMA_ADVISOR_MODEL` defaults to the configured vision model (`qwen3-vl:2b-instruct` if `OLLAMA_MODEL` is unset). Set `OLLAMA_ADVISOR_MODEL` to an installed model on the server at `OLLAMA_URL`, or set it to an empty value to disable the local advisor. When both `ANTHROPIC_API_KEY` and `CLAUDE_ADVISOR_MODEL` are set, the backend selects Claude. The advisor receives cosmetic concern scores and eligible optional questions. The request excludes face media and customer answers. Use **Test advisor connection** under **AI usage and metrics** to check model access. Monthly limits apply to both advisor and vision requests.

Store-credit refunds and checkout use MongoDB replica-set transactions. Customers can choose store credit when their balance covers the full checkout total. A cancellation or return to origin restores a store-credit payment to the same account.

The order detail pane can request a Shiprocket AWB for a packed, paid order. Configure the API user and pickup location in Shipping Settings and supply the real parcel dimensions, weight and delivery address when requesting an AWB. Courier tracking events use `POST /api/v1/webhooks/courier` with the configured `COURIER_WEBHOOK_TOKEN` as the `x-api-key` header.
