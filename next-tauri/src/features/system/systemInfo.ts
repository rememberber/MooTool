import type { SystemSnapshot } from '../../platform/contracts/diagnostics'

export const hardwareTabs = ['system', 'cpu', 'memory', 'storage', 'network'] as const
export type HardwareTab = (typeof hardwareTabs)[number]

export interface HardwareItem {
  label: string
  value: string
}

export interface HardwareGroup {
  title: string
  items: HardwareItem[]
}

export interface HardwareText {
  operatingSystem: string
  processor: string
  physicalMemory: string
  platform: string
  distribution: string
  kernel: string
  architecture: string
  hostName: string
  uptime: string
  serial: string
  manufacturer: string
  model: string
  timeZone: string
  brand: string
  vendor: string
  physicalCores: string
  logicalCores: string
  performanceCores: string
  efficiencyCores: string
  currentLoad: string
  cpuManufacturer: string
  family: string
  cpuModel: string
  baseSpeed: string
  maximumSpeed: string
  total: string
  used: string
  available: string
  active: string
  usage: string
  diskType: string
  mtu: string
  interfaceName: string
  speed: string
  status: string
  swapTotal: string
  swapUsed: string
  device: string
  capacity: string
  filesystem: string
  ipv4: string
  ipv6: string
  mac: string
  received: string
  sent: string
  uptimeValue: string
  bytes: (value: number) => string
}

export function hardwareGroups(snapshot: SystemSnapshot, tab: HardwareTab, text: HardwareText): HardwareGroup[] {
  if (tab === 'system') {
    return [{
      title: text.operatingSystem,
      items: [
        item(text.platform, snapshot.platform || snapshot.osName),
        item(text.distribution, snapshot.distribution || snapshot.osVersion),
        item(text.kernel, snapshot.kernelVersion),
        item(text.architecture, snapshot.architecture),
        item(text.hostName, snapshot.hostName),
        item(text.serial, snapshot.serial),
        item(text.manufacturer, snapshot.manufacturer),
        item(text.model, snapshot.model),
        item(text.uptime, text.uptimeValue),
        item(text.timeZone, hardwareTimeZone(snapshot.timeZone))
      ]
    }]
  }
  if (tab === 'cpu') {
    const { hardware } = snapshot
    const { manufacturer, brand } = processorBrand(snapshot.cpuBrand, snapshot.cpuVendor)
    return [{
      title: text.processor,
      items: [
        item(text.cpuManufacturer, manufacturer),
        item(text.brand, brand),
        item(text.vendor, snapshot.cpuVendor),
        item(text.family, hardware?.cpuFamily),
        item(text.cpuModel, hardware?.cpuModel),
        item(text.physicalCores, String(snapshot.physicalCores)),
        item(text.logicalCores, String(snapshot.logicalCores)),
        item(text.performanceCores, snapshot.performanceCores == null ? '' : String(snapshot.performanceCores)),
        item(text.efficiencyCores, snapshot.efficiencyCores == null ? '' : String(snapshot.efficiencyCores)),
        item(text.baseSpeed, ghz(hardware?.baseFrequencyMhz || snapshot.cpuFrequencyMhz)),
        item(text.maximumSpeed, ghz(hardware?.maxFrequencyMhz ?? 0)),
        item(text.currentLoad, `${snapshot.cpuUsagePercent.toFixed(1)}%`)
      ]
    }]
  }
  if (tab === 'memory') {
    const used = snapshot.usedMemoryBytes ?? Math.max(0, snapshot.totalMemoryBytes - snapshot.availableMemoryBytes)
    const usage = snapshot.totalMemoryBytes ? (used * 100 / snapshot.totalMemoryBytes).toFixed(1) + '%' : ''
    return [{
      title: text.physicalMemory,
      items: [
        item(text.total, text.bytes(snapshot.totalMemoryBytes)),
        item(text.used, text.bytes(used)),
        item(text.available, text.bytes(snapshot.availableMemoryBytes)),
        item(text.active, snapshot.activeMemoryBytes == null ? '' : text.bytes(snapshot.activeMemoryBytes)),
        item(text.usage, usage),
        item(text.swapTotal, text.bytes(snapshot.totalSwapBytes)),
        item(text.swapUsed, text.bytes(snapshot.usedSwapBytes))
      ]
    }]
  }
  if (tab === 'storage') {
    const devices = (snapshot.hardware?.physicalDisks ?? []).map((disk) => ({
      title: disk.model || disk.device || 'Disk',
      items: [
        item(text.device, disk.device),
        item(text.diskType, disk.kind),
        item(text.interfaceName, disk.interface),
        item(text.vendor, disk.vendor),
        item(text.model, disk.model),
        item(text.serial, disk.serial),
        item(text.capacity, text.bytes(disk.capacityBytes))
      ]
    }))
    const volumes = snapshot.disks.map((disk) => {
      const drive = /^[a-z]:[\\/]?$/i.test(disk.mountPoint) ? disk.mountPoint.slice(0, 2) : undefined
      const used = disk.usedBytes ?? Math.max(0, disk.totalBytes - disk.availableBytes)
      const usable = disk.usedBytes == null ? disk.totalBytes : used + disk.availableBytes
      return {
        title: drive || disk.mountPoint || disk.name,
        items: [
          item(text.filesystem, drive || disk.device || disk.name),
          item(text.diskType, disk.fileSystem),
          item(text.total, text.bytes(disk.totalBytes)),
          item(text.used, text.bytes(used)),
          item(text.available, text.bytes(disk.availableBytes)),
          item(text.usage, usable ? `${(used * 100 / usable).toFixed(1)}%` : '')
        ]
      }
    })
    return [...devices, ...volumes]
  }
  return snapshot.networkInterfaces.map((entry) => ({
    title: entry.displayName || entry.name,
    items: [
      item(text.interfaceName, entry.name),
      item(text.diskType, entry.kind),
      item(text.ipv4, firstAddress(entry.addresses, false)),
      item(text.ipv6, firstAddress(entry.addresses, true)),
      item(text.mac, entry.macAddress),
      item(text.mtu, entry.mtu ? String(entry.mtu) : ''),
      item(text.speed, entry.speedMbps != null && entry.speedMbps > 0 ? `${entry.speedMbps} Mbps` : ''),
      item(text.status, entry.status),
      item(text.received, text.bytes(entry.receivedBytes)),
      item(text.sent, text.bytes(entry.transmittedBytes))
    ]
  }))
}

export function hardwarePlainText(groups: HardwareGroup[]): string {
  return groups.flatMap((group) => [
    `========== ${group.title} ==========`,
    ...group.items.map((entry) => `${entry.label}: ${entry.value}`),
    ''
  ]).join('\n')
}

export function formatHardwareBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(2)} ${units[index]}`
}

export function formatHardwareUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return `${days}d ${hours}h ${minutes}m`
}

function item(label: string, value: string | undefined): HardwareItem {
  const text = value?.trim() ?? ''
  return { label, value: text && text !== 'undefined' ? text : '-' }
}

function hardwareTimeZone(zone?: string): string | undefined {
  // Windows can supply just the numeric UTC offset. Prefer the local IANA
  // identifier used by Electron when this is all the native probe returned.
  if (zone && /^UTC[+-]\d{2}:\d{2}$/.test(zone)) {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || zone
  }
  return zone
}

function processorBrand(raw: string, vendor?: string) {
  const label = raw.split('@')[0].replaceAll('(R)', '®').replaceAll('(TM)', '™')
    .replace(/\bCPU\b/g, '').replace(/\s+/g, ' ').trim()
  const names = ['Apple', 'Intel', 'AMD', 'Hygon', 'QEMU', 'VMware', 'SiFive', 'Qualcomm']
  const manufacturer = names.find(name => label.toLowerCase().startsWith(name.toLowerCase()))
    ?? names.find(name => vendor?.toLowerCase().includes(name.toLowerCase()))
  const brand = manufacturer && label.toLowerCase().startsWith(manufacturer.toLowerCase())
    ? label.slice(manufacturer.length).replace(/^[®™\s]+/, '') : label
  return { manufacturer: manufacturer || vendor, brand: brand || label }
}

function ghz(mhz: number): string {
  return mhz > 0 ? `${mhz / 1000} GHz` : ''
}

function firstAddress(addresses: string[], ipv6: boolean): string {
  return addresses
    .map((address) => address.split('/')[0] ?? address)
    .find((address) => ipv6 ? address.includes(':') : address.includes('.') && !address.includes(':')) ?? ''
}
