// Exact codes from the Tianyi Cloud ECS GPU specifications. G7 uses vGPU profiles.
// https://www.ctyun.cn/document/10026730/10231220
const documented = new Map([
  ['p8a.6xlarge.4','NVIDIA A100 × 1'],
  ['p8a.12xlarge.4','NVIDIA A100 × 2'],
  ['p8a.24xlarge.4','NVIDIA A100 × 4'],
  ['pi7.4xlarge.4','NVIDIA A10 × 1'],
  ['pi7.8xlarge.4','NVIDIA A10 × 2'],
  ['pi7.16xlarge.4','NVIDIA A10 × 4'],
  ['g7.2xlarge.4','NVIDIA A10 vGPU（6 GiB）'],
  ['g7.4xlarge.4','NVIDIA A10 vGPU（12 GiB）'],
  ['g7.8xlarge.4','NVIDIA A10 vGPU（24 GiB）'],
]);

export function documentedGpuLabel(code) {
  return documented.get(code.toLowerCase()) ?? null;
}

export function apiGpuLabel(row) {
  const text = value => typeof value === 'string' && /^[\p{L}\p{N} ._()+/-]{1,48}$/u.test(value.trim()) ? value.trim() : '';
  const type = text(row.gpuType);
  const count = row.gpuCount;
  if (!type || !Number.isInteger(count) || count < 1 || count > 64) return null;
  const vendor = text(row.gpuVendor).replace(/^nvidia$/i,'NVIDIA');
  const name = vendor && !type.toLowerCase().startsWith(vendor.toLowerCase()+' ') ? `${vendor} ${type}` : type;
  const kind = /^(?:g[567]s?|p8av)\./i.test(row.flavorName) ? ' vGPU' : '';
  return `${name}${kind} × ${count}`;
}
