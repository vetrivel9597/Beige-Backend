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
