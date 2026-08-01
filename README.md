# Relay server

A tiny WebSocket relay so two players can connect without either of them
port-forwarding or using a tunneling tool. Both the host and any joining
players make outbound connections *to this server*, and it forwards traffic
between them.

## Deploying (Render.com free tier)

1. Push this repo (or at least the `relay_server` folder) to a GitHub repo.
2. On [render.com](https://render.com), click **New +** → **Web Service**, connect the repo.
3. Set:
   - **Root Directory**: `relay_server`
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `npm start`
   - **Instance Type**: Free
4. Deploy. Render gives you a public URL like `https://your-relay.onrender.com`.
5. In the game's main menu, use the WebSocket URL `wss://your-relay.onrender.com`
   as the relay address (https → wss, http → ws).

Note: Render's free tier spins the service down after inactivity and takes
~30-60s to wake back up on the next connection. That's fine for a casual
farming game — just expect the first host/join of the day to take a moment.

## Running locally (for testing on the same network)

```bash
cd relay_server
npm install
node server.js
```

This starts the relay on `ws://localhost:8787`. Use that as the relay
address in-game when both players are testing on the same machine/network.
