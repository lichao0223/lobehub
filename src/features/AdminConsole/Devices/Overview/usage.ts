'use client';

/**
 * The console re-uses the personal device page's usage primitives instead of
 * carrying a second copy — same thresholds, same colors, same segmented bar
 * as upstream's device cards and stat cards. Re-exported under the names the
 * console previously imported from `./usage`, so callers stay untouched.
 */
export { USAGE_COLOR, usageTextColor } from '@/features/DeviceManager/DeviceHealth/shared';
export { UsageBar } from '@/features/DeviceManager/DeviceHealth/UsageMeter';
