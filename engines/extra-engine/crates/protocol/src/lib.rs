//! Minecraft Java protocol: handshake/login/play, packets, compression, encryption, versions.

use anyhow::Result;
use bytes::BytesMut;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub enum ConnectionState {
    Handshake,
    Status,
    Login,
    Play,
    Disconnect,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProtocolVersion {
    pub name: String,      // e.g. "1.21.1"
    pub protocol: i32,     // protocol number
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
}

impl Connection {
    pub fn new() -> Self {
        Self { state: ConnectionState::Handshake, compression_threshold: None, encrypted: false }
    }
}

pub trait Packet: Sized {
    const ID: i32;
    fn encode(&self, buf: &mut BytesMut) -> Result<()>;
    fn decode(buf: &mut BytesMut) -> Result<Self>;
}

pub async fn connect(_host: &str, _port: u16, _version: &ProtocolVersion) -> Result<Connection> {
    // TODO: TCP connect, handshake, login, compression/encryption negotiation.
    anyhow::bail!("protocol connect not implemented yet")
}
