export function counterTransport(deviceId: string): 'USB' | 'BLE' {
  return deviceId.startsWith('usb:') || deviceId.startsWith('usbport:') ? 'USB' : 'BLE'
}

// USB IDENTIFY exposes the firmware's Bluetooth MAC. Opaque BLE identifiers
// (including CoreBluetooth UUIDs) and fallback USB port names must stay distinct.
export function counterIdentity(deviceId: string): string {
  if (/^usb:[0-9a-f]{12}$/i.test(deviceId)) return deviceId.toUpperCase()
  if (/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(deviceId)) {
    return 'USB:' + deviceId.replaceAll(':', '').toUpperCase()
  }
  return deviceId
}
