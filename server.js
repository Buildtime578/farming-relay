// Minimal room-based WebSocket relay for Godot multiplayer.
//
// Both the hosting player and joining players make OUTBOUND connections to
// this server, so neither of them needs to port-forward or expose anything.
// The relay just routes small binary envelopes between peers in the same
// room; it does not understand or need to understand game data.
//
// Wire format (every message is a single WebSocket frame):
//   Control messages: JSON text frames, see below.
//   Data messages: binary frames shaped as:
//     [0]     u8   message type = 1 (DATA)
//     [1..4]  u32  sender peer id (little-endian) -- filled in by the relay
//     [5..8]  u32  target peer id (little-endian) -- 0 means "broadcast to room"
//     [9..]   payload bytes (opaque to the relay)
//
//   Little-endian to match Godot's PackedByteArray.encode_u32/decode_u32.
//
// Control messages (JSON, one object per frame):
//   -> {"type":"host"}
//   <- {"type":"hosting","code":"AB12","peerId":1}
//   -> {"type":"join","code":"AB12"}
//   <- {"type":"joined","code":"AB12","peerId":2,"peers":[1]}
//   <- {"type":"peer_joined","peerId":3}          (sent to existing room members)
//   <- {"type":"peer_left","peerId":3}
//   <- {"type":"error","message":"..."}
//
// Run with: npm install && node server.js
// PORT env var controls the listening port (defaults to 8787).

const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8787;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion
const MAX_ROOM_SIZE = 8;

const wss = new WebSocketServer({ port: PORT });
console.log(`Relay server listening on port ${PORT}`);

/** @type {Map<string, Room>} */
const rooms = new Map();

class Room {
	constructor(code, hostSocket) {
		this.code = code;
		this.nextPeerId = 1;
		/** @type {Map<number, import('ws').WebSocket>} */
		this.peers = new Map();
		this.addPeer(hostSocket);
	}

	addPeer(socket) {
		const id = this.nextPeerId++;
		this.peers.set(id, socket);
		socket.peerId = id;
		socket.roomCode = this.code;
		return id;
	}

	removePeer(id) {
		this.peers.delete(id);
	}

	broadcastControl(json, exceptPeerId = null) {
		const text = JSON.stringify(json);
		for (const [id, sock] of this.peers) {
			if (id !== exceptPeerId && sock.readyState === sock.OPEN) sock.send(text);
		}
	}
}

function randomCode() {
	let code;
	do {
		code = '';
		for (let i = 0; i < 4; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
	} while (rooms.has(code));
	return code;
}

function sendControl(socket, json) {
	if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(json));
}

wss.on('connection', (socket) => {
	socket.on('message', (data, isBinary) => {
		if (!isBinary) {
			handleControl(socket, data);
		} else {
			handleData(socket, data);
		}
	});

	socket.on('close', () => handleClose(socket));
	socket.on('error', () => handleClose(socket));
});

function handleControl(socket, raw) {
	let msg;
	try {
		msg = JSON.parse(raw.toString());
	} catch (e) {
		return sendControl(socket, { type: 'error', message: 'bad json' });
	}

	if (msg.type === 'host') {
		if (socket.roomCode) return sendControl(socket, { type: 'error', message: 'already in a room' });
		const code = randomCode();
		const room = new Room(code, socket);
		rooms.set(code, room);
		sendControl(socket, { type: 'hosting', code, peerId: socket.peerId });
		return;
	}

	if (msg.type === 'join') {
		const code = String(msg.code || '').toUpperCase();
		const room = rooms.get(code);
		if (!room) return sendControl(socket, { type: 'error', message: 'room not found' });
		if (room.peers.size >= MAX_ROOM_SIZE) return sendControl(socket, { type: 'error', message: 'room full' });

		const existingPeers = Array.from(room.peers.keys());
		const id = room.addPeer(socket);
		sendControl(socket, { type: 'joined', code, peerId: id, peers: existingPeers });
		room.broadcastControl({ type: 'peer_joined', peerId: id }, id);
		return;
	}

	sendControl(socket, { type: 'error', message: 'unknown message type' });
}

function handleData(socket, buf) {
	const room = rooms.get(socket.roomCode);
	if (!room || !socket.peerId) return;
	if (buf.length < 9) return;

	// Overwrite the sender field with the true peer id so clients can't spoof it.
	// Godot's PackedByteArray.encode_u32/decode_u32 are little-endian, so we
	// must match that here rather than using network byte order.
	const out = Buffer.from(buf);
	out.writeUInt8(1, 0);
	out.writeUInt32LE(socket.peerId, 1);
	const targetId = out.readUInt32LE(5);

	if (targetId === 0) {
		for (const [id, sock] of room.peers) {
			if (id !== socket.peerId && sock.readyState === sock.OPEN) sock.send(out);
		}
	} else {
		const target = room.peers.get(targetId);
		if (target && target.readyState === target.OPEN) target.send(out);
	}
}

function handleClose(socket) {
	const room = rooms.get(socket.roomCode);
	if (!room) return;
	room.removePeer(socket.peerId);
	room.broadcastControl({ type: 'peer_left', peerId: socket.peerId });
	if (room.peers.size === 0) rooms.delete(room.code);
}
