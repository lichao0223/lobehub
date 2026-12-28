'use client';

import { Select } from '@lobehub/ui';
import type { ExtendParamsType } from 'model-bank';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { EXTEND_PARAMS_OPTIONS, TITLE_KEY_ALIASES } from '@/features/Settings/provider/features/ModelList/CreateNewModelModal/extendParamsOptions';

interface ExtendParamsFieldProps {
  onChange?: (value: ExtendParamsType[]) => void;
  value?: ExtendParamsType[];
}

/**
 * The admin console's extend-param default picker: the same key list and
 * translated titles as the personal custom-model dialog, without that
 * dialog's preview popovers and their ModelSwitchPanel / chat-store deps.
 */
const ExtendParamsField = memo<ExtendParamsFieldProps>(({ value, onChange }) => {
  const { t } = useTranslation('modelProvider');
  const { t: tChat } = useTranslation('chat');

  const options = useMemo(
    () =>
      EXTEND_PARAMS_OPTIONS.map(({ key }) => {
        const titleKey = TITLE_KEY_ALIASES[key] ?? key;
        return {
          label: String(tChat(`extendParams.${titleKey}.title`, { defaultValue: key })),
          value: key,
        };
      }),
    [tChat],
  );

  const placeholder = String(t('providerModels.item.modelConfig.extendParams.placeholder'));

  return (
    <Select
      allowClear
      mode={'multiple'}
      options={options}
      placeholder={placeholder}
      style={{ width: '100%' }}
      value={value}
      onChange={(val) => onChange?.(val as ExtendParamsType[])}
    />
  );
});

export default ExtendParamsField;
