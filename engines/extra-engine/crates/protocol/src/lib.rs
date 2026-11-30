//! Minecraft Java protocol (1.20.4 / protocol 765) - minimal client foundation.
//!
//! Implements: VarInt, packet framing, handshake, login start, login success,
//! compression, keep-alive, disconnect. Enough to connect to offline-mode servers.

use anyhow::{anyhow, Context, Result};
use bytes::{Buf, BufMut, BytesMut};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tracing::{debug, info, warn};
use uuid::Uuid;

pub const PROTOCOL_1_20_4: i32 = 765;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum ConnectionState {
    Handshake,
    Status,
    Login,
    Configuration,
    Play,
    Disconnect,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProtocolVersion {
    pub name: String,
    pub protocol: i32,
}

impl ProtocolVersion {
    pub fn v1_20_4() -> Self { Self { name: "1.20.4".into(), protocol: PROTOCOL_1_20_4 } }
}

#[derive(Debug, Clone)]
pub struct PacketFrame {
    pub id: i32,
    pub data: BytesMut,
}

pub struct Connection {
    pub state: ConnectionState,
    pub compression_threshold: Option<i32>,
    pub encrypted: bool,
    stream: TcpStream,
    read_buf: BytesMut,
}

impl Connection {
    pub fn new(stream: TcpStream) -> Self {
        Self { state: ConnectionState::Handshake, compression_threshold: None, encrypted: false, stream, read_buf: BytesMut::with_capacity(8192) }
    }

    pub async fn send_packet(&mut self, id: i32, payload: &[u8]) -> Result<()> {
        let mut body = BytesMut::new();
        write_varint(&mut body, id);
        body.extend_from_slice(payload);

        let mut framed = BytesMut::new();
        if let Some(threshold) = self.compression_threshold {
            if body.len() >= threshold as usize {
                // compressed: [packet_len][data_len][compressed_data]
                let compressed = compress_zlib(&body)?;
                let mut inner = BytesMut::new();
                write_varint(&mut inner, body.len() as i32);
                inner.extend_from_slice(&compressed);
                write_varint(&mut framed, inner.len() as i32);
                framed.extend_from_slice(&inner);
            } else {
                let mut inner = BytesMut::new();
                write_varint(&mut inner, 0); // uncompressed
                inner.extend_from_slice(&body);
                write_varint(&mut framed, inner.len() as i32);
                framed.extend_from_slice(&inner);
            }
        } else {
            write_varint(&mut framed, body.len() as i32);
            framed.extend_from_slice(&body);
        }
        self.stream.write_all(&framed).await?;
        self.stream.flush().await?;
        Ok(())
    }

    pub async fn read_packet(&mut self) -> Result<PacketFrame> {
        loop {
            if let Some(frame) = self.try_decode_frame()? {
                return Ok(frame);
            }
            let mut tmp = [0u8; 8192];
            let n = self.stream.read(&mut tmp).await?;
            if n == 0 { return Err(anyhow!("connection closed")); }
            self.read_buf.extend_from_slice(&tmp[..n]);
        }
    }

    fn try_decode_frame(&mut self) -> Result<Option<PacketFrame>> {
        let mut buf = self.read_buf.clone();
        let Some(packet_len) = try_read_varint(&mut buf)? else { return Ok(None); };
        let packet_len = packet_len as usize;
        if buf.len() < packet_len { return Ok(None); }

        // consume length varint bytes from read_buf
        let total_len_varint = self.read_buf.len() - buf.len() - 0; // buf was cloned after? better track
        // simpler: reparse from original
        let mut original = self.read_buf.clone();
        let _ = read_varint(&mut original)?; // packet len
        let consumed_header = self.read_buf.len() - original.len();
        let mut payload = self.read_buf.split_to(consumed_header + packet_len);
        let _ = read_varint(&mut payload)?; // drop packet len

        let mut data = if let Some(_threshold) = self.compression_threshold {
            let data_len = read_varint(&mut payload)?;
            if data_len == 0 {
                payload
            } else {
                let decompressed = decompress_zlib(&payload, data_len as usize)?;
                BytesMut::from(&decompressed[..])
            }
        } else {
            payload
        };

        let id = read_varint(&mut data)?;
        Ok(Some(PacketFrame { id, data }))
    }
}

// ---- VarInt ----
pub fn write_varint(buf: &mut BytesMut, mut value: i32) {
    let mut v = value as u32;
    loop {
        let mut byte = (v & 0x7F) as u8;
        v >>= 7;
        if v != 0 { byte |= 0x80; }
        buf.put_u8(byte);
        if v == 0 { break; }
    }
}

pub fn read_varint(buf: &mut impl Buf) -> Result<i32> {
    let mut num_read = 0u32;
    let mut result: u32 = 0;
    loop {
        if !buf.has_remaining() { return Err(anyhow!("varint eof")); }
        let read = buf.get_u8();
        result |= ((read & 0x7F) as u32) << (7 * num_read);
        num_read += 1;
        if num_read > 5 { return Err(anyhow!("varint too big")); }
        if (read & 0x80) == 0 { break; }
    }
    Ok(result as i32)
}

pub fn try_read_varint(buf: &mut impl Buf) -> Result<Option<i32>> {
    let mut num_read = 0u32;
    let mut result: u32 = 0;
    let mut clone = buf.chunk().to_vec(); // not ideal, but simple
    // use a peek approach on BytesMut clone
    let mut idx = 0usize;
    let data = buf.chunk();
    loop {
        if idx >= data.len() { return Ok(None); }
        let read = data[idx]; idx += 1;
        result |= ((read & 0x7F) as u32) << (7 * num_read);
        num_read += 1;
        if num_read > 5 { return Err(anyhow!("varint too big")); }
        if (read & 0x80) == 0 { break; }
    }
    buf.advance(idx);
    Ok(Some(result as i32))
}

pub fn write_string(buf: &mut BytesMut, s: &str) {
    let bytes = s.as_bytes();
    write_varint(buf, bytes.len() as i32);
    buf.extend_from_slice(bytes);
}

pub fn read_string(buf: &mut impl Buf) -> Result<String> {
    let len = read_varint(buf)? as usize;
    if buf.remaining() < len { return Err(anyhow!("string eof")); }
    let mut bytes = vec![0u8; len];
    buf.copy_to_slice(&mut bytes);
    Ok(String::from_utf8(bytes)?)
}

pub fn write_u16(buf: &mut BytesMut, v: u16) { buf.put_u16(v); }
pub fn write_u64(buf: &mut BytesMut, v: u64) { buf.put_u64(v); }
pub fn write_uuid(buf: &mut BytesMut, u: Uuid) { buf.extend_from_slice(u.as_bytes()); }
pub fn read_uuid(buf: &mut impl Buf) -> Result<Uuid> {
    if buf.remaining() < 16 { return Err(anyhow!("uuid eof")); }
    let mut b = [0u8;16];
    buf.copy_to_slice(&mut b);
    Ok(Uuid::from_bytes(b))
}

fn compress_zlib(data: &[u8]) -> Result<Vec<u8>> {
    use std::io::Write;
    let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
    enc.write_all(data)?;
    Ok(enc.finish()?)
}

fn decompress_zlib(data: &[u8], expected: usize) -> Result<Vec<u8>> {
    use std::io::Read;
    let mut dec = flate2::read::ZlibDecoder::new(data);
    let mut out = Vec::with_capacity(expected);
    dec.read_to_end(&mut out)?;
    Ok(out)
}

// ---- High level connect ----
pub struct LoginResult {
    pub username: String,
    pub uuid: Uuid,
}

pub async fn connect_offline(host: &str, port: u16, username: &str, version: &ProtocolVersion) -> Result<(Connection, LoginResult)> {
    info!("connecting to {host}:{port} as {username} proto {}", version.protocol);
    let stream = TcpStream::connect((host, port)).await.context("tcp connect")?;
    stream.set_nodelay(true)?;
    let mut conn = Connection::new(stream);

    // Handshake (state=login: 2)
    let mut hs = BytesMut::new();
    write_varint(&mut hs, version.protocol);
    write_string(&mut hs, host);
    write_u16(&mut hs, port);
    write_varint(&mut hs, 2); // next state login
    conn.send_packet(0x00, &hs).await?;
    conn.state = ConnectionState::Login;

    // Login Start
    let mut ls = BytesMut::new();
    write_string(&mut ls, username);
    write_uuid(&mut ls, Uuid::nil()); // 1.20.4 expects uuid in login start
    conn.send_packet(0x00, &ls).await?;

    // Login loop
    loop {
        let pkt = conn.read_packet().await?;
        match pkt.id {
            0x02 => { // Login Success
                let mut d = pkt.data;
                let uuid = read_uuid(&mut d)?;
                let name = read_string(&mut d)?;
                // properties count + properties
                if d.has_remaining() {
                    let count = read_varint(&mut d)? as usize;
                    for _ in 0..count {
                        let _k = read_string(&mut d)?;
                        let _v = read_string(&mut d)?;
                        let signed = if d.has_remaining() { d.get_u8() != 0 } else { false };
                        if signed { let _sig = read_string(&mut d)?; }
                    }
                }
                info!("login success: {name} {uuid}");
                // 1.20.2+: send Login Acknowledged and enter Configuration
                conn.send_packet(0x03, &[]).await?;
                conn.state = ConnectionState::Configuration;
                info!("entering configuration state");
                handle_configuration(&mut conn).await?;
                return Ok((conn, LoginResult { username: name, uuid }));
            }
            0x03 => { // Set Compression
                let mut d = pkt.data;
                let threshold = read_varint(&mut d)?;
                conn.compression_threshold = Some(threshold);
                debug!("compression threshold {threshold}");
            }
            0x00 => { // Disconnect (login)
                let mut d = pkt.data;
                let reason = read_string(&mut d)?;
                return Err(anyhow!("login disconnect: {reason}"));
            }
            0x01 => { // Encryption Request - offline only, cannot handle
                return Err(anyhow!("server requires online-mode (encryption)"));
            }
            0x04 => { // Login Plugin Request
                let mut d = pkt.data;
                let msg_id = read_varint(&mut d)?;
                // respond with Login Plugin Response (id 0x02) with no data? understood=false
                let mut resp = BytesMut::new();
                write_varint(&mut resp, msg_id);
                resp.put_u8(0); // not understood
                conn.send_packet(0x02, &resp).await?;
            }
            other => {
                warn!("unexpected login packet 0x{other:02x}");
            }
        }
    }
}

async fn handle_configuration(conn: &mut Connection) -> Result<()> {
    // Send Client Information (configuration serverbound 0x00)
    let mut ci = BytesMut::new();
    write_string(&mut ci, "en_us"); // locale
    ci.put_u8(8); // view distance
    write_varint(&mut ci, 0); // chat mode: enabled
    ci.put_u8(1); // chat colors
    ci.put_u8(0x7F); // displayed skin parts (all)
    write_varint(&mut ci, 1); // main hand: right
    ci.put_u8(0); // disable text filtering
    ci.put_u8(1); // allow server listings
    conn.send_packet(0x00, &ci).await?;
    debug!("sent client information");

    loop {
        let pkt = conn.read_packet().await?;
        match pkt.id {
            0x01 => { // Disconnect
                let mut d = pkt.data;
                let reason = read_string(&mut d).unwrap_or_else(|_| "<unknown>".into());
                return Err(anyhow!("config disconnect: {reason}"));
            }
            0x02 => { // Finish Configuration
                conn.send_packet(0x03, &[]).await?; // Finish Configuration ack
                conn.state = ConnectionState::Play;
                info!("configuration finished, entering play");
                return Ok(());
            }
            0x03 => { // Keep Alive
                let mut d = pkt.data;
                if d.remaining() >= 8 {
                    let id = d.get_i64();
                    let mut resp = BytesMut::new();
                    resp.put_i64(id);
                    conn.send_packet(0x04, &resp).await?;
                }
            }
            0x04 => { // Ping
                let mut d = pkt.data;
                if d.remaining() >= 4 {
                    let id = d.get_i32();
                    let mut resp = BytesMut::new();
                    resp.put_i32(id);
                    conn.send_packet(0x05, &resp).await?; // Pong
                }
            }
            0x0E => { // Known Packs (1.20.5 changed IDs; in 1.20.4 this is 0x0E)
                // respond with Known Packs (serverbound 0x07) - empty
                let mut resp = BytesMut::new();
                write_varint(&mut resp, 0); // no known packs
                conn.send_packet(0x07, &resp).await?;
                debug!("responded to known packs");
            }
            0x05 => { // Registry Data - large, just ignore
                debug!("registry data packet ({} bytes)", pkt.data.len());
            }
            0x07 => { // Add Resource Pack (1.20.3+) or other; ignore
                debug!("config packet 0x07 len={}", pkt.data.len());
            }
            0x0B => { // Update Tags
                debug!("update tags");
            }
            0x0A => { // Feature Flags
                debug!("feature flags");
            }
            other => {
                debug!("config packet 0x{other:02x} len={}", pkt.data.len());
            }
        }
    }
}
