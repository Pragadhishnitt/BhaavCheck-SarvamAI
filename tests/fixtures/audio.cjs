// Mono PCM at 8 kHz for isolated browser playback.
function silentWav(seconds = 0.3) {
  const bytes = seconds * 16000
  const buf = Buffer.alloc(44 + bytes)
  buf.write('RIFF')
  buf.writeUInt32LE(bytes + 36, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(8000, 24)
  buf.writeUInt32LE(16000, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(bytes, 40)
  return buf
}

module.exports = { silentWav }
