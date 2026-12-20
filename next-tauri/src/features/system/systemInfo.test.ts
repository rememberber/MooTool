import { describe, expect, it } from 'vitest'
import type { SystemSnapshot } from '../../platform/contracts/diagnostics'
import { formatHardwareBytes, formatHardwareUptime, hardwareGroups, hardwarePlainText, type HardwareText } from './systemInfo'

const text: HardwareText = {
  operatingSystem: '操作系统', processor: '处理器', physicalMemory: '物理内存',
  platform: '平台', distribution: '发行版', kernel: '内核', architecture: '架构', hostName: '主机名', uptime: '运行时间',
  serial: '序列号', manufacturer: '制造商', model: '型号', timeZone: '时区',
  brand: '品牌', vendor: '供应商', physicalCores: '物理核心', logicalCores: '逻辑核心',
  performanceCores: '性能核心', efficiencyCores: '能效核心', currentLoad: '当前负载',
  cpuManufacturer: '制造商', family: '系列', cpuModel: '型号', baseSpeed: '基础频率', maximumSpeed: '最高频率',
  total: '总计', used: '已用', available: '可用', active: '活跃', usage: '使用率', swapTotal: '交换空间总计', swapUsed: '交换空间已用',
  device: '设备', diskType: '类型', capacity: '容量', filesystem: '文件系统', ipv4: 'IPv4', ipv6: 'IPv6', mac: 'MAC', mtu: 'MTU', interfaceName: '接口', speed: '速度', status: '状态', received: '接收', sent: '发送',
  uptimeValue: '1 天 0 小时',
  bytes: (value) => `${value} B`
}

const snapshot: SystemSnapshot = {
  osName: 'Darwin', osVersion: '25', kernelVersion: '25.0.0', hostName: 'moo', architecture: 'arm64',
  cpuBrand: 'Apple M', physicalCores: 8, logicalCores: 8, totalMemoryBytes: 1000, availableMemoryBytes: 400,
  processMemoryBytes: 10, uptimeSeconds: 86_400, cpuUsagePercent: 12.5, cpuFrequencyMhz: 3200,
  totalSwapBytes: 0, usedSwapBytes: 0,
  disks: [{ name: 'disk0', mountPoint: '/', fileSystem: 'apfs', totalBytes: 500, availableBytes: 200, removable: false }],
  networkInterfaces: [{ name: 'en0', addresses: ['127.0.0.1', 'fe80::1'], macAddress: 'aa:bb', receivedBytes: 3, transmittedBytes: 4 }]
}

describe('hardware sections', () => {
  it('formats the system tab like Electron plain text', () => {
    expect(hardwarePlainText(hardwareGroups(snapshot, 'system', text))).toBe([
      '========== 操作系统 ==========',
      '平台: Darwin',
      '发行版: 25',
      '内核: 25.0.0',
      '架构: arm64',
      '主机名: moo',
      '序列号: -',
      '制造商: -',
      '型号: -',
      '运行时间: 1 天 0 小时',
      '时区: -',
      ''
    ].join('\n'))
  })

  it('distinguishes used and active memory and still reads older snapshots', () => {
    const memory = (data: Partial<SystemSnapshot>) =>
      hardwareGroups({ ...snapshot, ...data }, 'memory', text)[0].items.map(({ value }) => value)
    expect(memory({ usedMemoryBytes: 900, activeMemoryBytes: 600 }))
      .toEqual(['1000 B', '900 B', '400 B', '600 B', '90.0%', '0 B', '0 B'])
    expect(memory({})[1]).toBe('600 B')
    expect(memory({ totalMemoryBytes: 0, availableMemoryBytes: 0 })[4]).toBe('-')
  })

  it('uses drive letters and distinguishes Windows adapter names from interface aliases', () => {
    const data = {
      ...snapshot,
      disks: [{ ...snapshot.disks[0], name: 'System', mountPoint: 'C:\\', fileSystem: 'NTFS' }],
      networkInterfaces: [{ ...snapshot.networkInterfaces[0], name: 'Wi-Fi', displayName: 'Wireless AX' }]
    }
    const volume = hardwareGroups(data, 'storage', text)[0]
    expect(volume.title).toBe('C:')
    expect(volume.items[0].value).toBe('C:')
    const adapter = hardwareGroups(data, 'network', text)[0]
    expect(adapter.title).toBe('Wireless AX')
    expect(adapter.items[0].value).toBe('Wi-Fi')
  })

  it('splits interface addresses and names the processor frequency in GHz', () => {
    expect(hardwareGroups(snapshot, 'cpu', text)[0]?.items.find((entry) => entry.label === '基础频率')?.value).toBe('3.2 GHz')
    expect(hardwareGroups(snapshot, 'cpu', text)[0]?.items.find((entry) => entry.label === '最高频率')?.value).toBe('-')
    expect(formatHardwareBytes(1536)).toBe('1.50 KB')
    expect(formatHardwareUptime(86_400)).toBe('1d 0h 0m')
    const network = hardwareGroups(snapshot, 'network', text)[0]
    expect(network?.items.find((entry) => entry.label === 'IPv4')?.value).toBe('127.0.0.1')
    expect(network?.items.find((entry) => entry.label === 'IPv6')?.value).toBe('fe80::1')
  })

  it('separates the processor manufacturer, brand and native model fields', () => {
    const groups = hardwareGroups({
      ...snapshot,
      cpuBrand: 'Intel(R) Core(TM) i7 CPU @ 2.40GHz',
      cpuVendor: 'GenuineIntel',
      hardware: { cpuFamily: '6', cpuModel: '142', baseFrequencyMhz: 2400, maxFrequencyMhz: 4200, physicalDisks: [] }
    }, 'cpu', text)
    expect(groups[0].items.map(({ value }) => value)).toEqual([
      'Intel', 'Core™ i7', 'GenuineIntel', '6', '142', '8', '8', '-', '-', '2.4 GHz', '4.2 GHz', '12.5%'
    ])
    expect(hardwareGroups(snapshot, 'cpu', text)[0].items.slice(0, 2).map(item => item.value)).toEqual(['Apple', 'M'])
  })

  it('orders physical devices before filesystems and uses the space available to each volume', () => {
    const groups = hardwareGroups({
      ...snapshot,
      hardware: {
        cpuFamily: '', cpuModel: '', baseFrequencyMhz: null, maxFrequencyMhz: null,
        physicalDisks: [{
          device: '/dev/disk0', kind: 'SSD', interface: 'NVMe', vendor: 'Demo', model: 'Demo SSD',
          serial: 'AB****CD', capacityBytes: 1000
        }]
      },
      disks: [{ ...snapshot.disks[0], device: '/dev/disk3s1', usedBytes: 50 }]
    }, 'storage', text)
    expect(hardwarePlainText(groups)).toBe([
      '========== Demo SSD ==========', '设备: /dev/disk0', '类型: SSD', '接口: NVMe', '供应商: Demo',
      '型号: Demo SSD', '序列号: AB****CD', '容量: 1000 B', '',
      '========== / ==========', '文件系统: /dev/disk3s1', '类型: apfs', '总计: 500 B', '已用: 50 B',
      '可用: 200 B', '使用率: 20.0%', ''
    ].join('\n'))
    const legacy = hardwareGroups(snapshot, 'storage', text)[0]
    expect(legacy.items.map(({ value }) => value)).toEqual(['disk0', 'apfs', '500 B', '300 B', '200 B', '60.0%'])
  })

  it('shows Electron hardware rows only when the snapshot has a value', () => {
    const detailed: SystemSnapshot = {
      ...snapshot,
      serial: 'FV****6L',
      manufacturer: 'Apple Inc.',
      model: 'Mac14,5',
      timeZone: 'Asia/Shanghai',
      cpuVendor: 'Apple',
      performanceCores: 6,
      efficiencyCores: 2,
      activeMemoryBytes: 250,
      disks: [{ ...snapshot.disks[0], kind: 'SSD' }],
      networkInterfaces: [{ ...snapshot.networkInterfaces[0], mtu: 1500 }]
    }
    const system = hardwareGroups(detailed, 'system', text)[0]?.items.map((entry) => `${entry.label}=${entry.value}`)
    expect(system).toContain('序列号=FV****6L')
    expect(system).toContain('时区=Asia/Shanghai')
    const cpu = hardwareGroups(detailed, 'cpu', text)[0]?.items.map((entry) => `${entry.label}=${entry.value}`)
    expect(cpu).toContain('性能核心=6')
    expect(cpu).toContain('能效核心=2')
    expect(hardwareGroups(detailed, 'memory', text)[0]?.items.find((entry) => entry.label === '活跃')?.value).toBe('250 B')
    expect(hardwareGroups(detailed, 'storage', text)[0]?.items.find((entry) => entry.label === '类型')?.value).toBe('apfs')
    expect(hardwareGroups(detailed, 'network', text)[0]?.items.find((entry) => entry.label === 'MTU')?.value).toBe('1500')
  })
})
