import { BRANDING_NAME } from '@lobechat/business-const';
import { type LobeHubProps } from '@lobehub/ui/brand';
import { LobeHub } from '@lobehub/ui/brand';
import { memo } from 'react';

import { isCustomBranding } from '@/const/version';

export const OrgBrand = memo<LobeHubProps>((props) => {
  if (isCustomBranding) {
    return <span>{BRANDING_NAME}</span>;
  }

  return <LobeHub {...props} />;
});
