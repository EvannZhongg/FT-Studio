import { counterIdentity, counterTransport } from '../../../../shared/counter-identity.mts'

export function availableDevices(devices, bindings, currentIndex, currentType) {
  const used = new Set()
  bindings.forEach((binding, index) => {
    if (binding.primaryDeviceId && (index !== currentIndex || currentType !== 'pri'))
      used.add(counterIdentity(binding.primaryDeviceId))
    if (
      binding.mode === 'DUAL' &&
      binding.secondaryDeviceId &&
      (index !== currentIndex || currentType !== 'sec')
    )
      used.add(counterIdentity(binding.secondaryDeviceId))
  })
  return devices.filter((device) => !used.has(counterIdentity(device.address)))
}

export function getDeviceDisplayName(device) {
  const transport = device.transport ? `[${device.transport}] ` : ''
  const suffix = device.transport === 'USB' && device.path ? device.path : device.address
  if (device.remark) return `${transport}${device.remark} (${device.name})`
  return device.name === suffix ? `${transport}${suffix}` : `${transport}${device.name} (${suffix})`
}

// Connected BLE counters can stop advertising while they are in use.
export function includeBoundDevices(scanned, referees, remarks) {
  const options = new Map(scanned.map((device) => [device.address, device]))
  for (const { primaryDeviceId, secondaryDeviceId } of referees) {
    for (const id of [primaryDeviceId, secondaryDeviceId]) {
      if (!id || options.has(id)) continue
      options.set(id, {
        address: id,
        name: id,
        remark: remarks?.[id] || '',
        transport: counterTransport(id)
      })
    }
  }
  return [...options.values()]
}
