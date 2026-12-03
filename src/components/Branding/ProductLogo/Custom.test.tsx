import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import CustomLogo from './Custom';

const branding = vi.hoisted(() => ({ BRANDING_LOGO_URL: '', BRANDING_NAME: '御风Hub' }));

vi.mock('@lobechat/business-const', () => branding);

describe('CustomLogo', () => {
  beforeEach(() => {
    branding.BRANDING_LOGO_URL = '';
  });

  // Regression: the fork keeps BRANDING_LOGO_URL empty, so an empty src used to render the
  // sign-in / onboarding header as a broken image with only alt text.
  it('falls back to the bundled app icon when BRANDING_LOGO_URL is empty', () => {
    render(<CustomLogo size={40} />);

    expect(screen.getByRole('img', { name: '御风Hub' }).getAttribute('src')).toBe(
      '/app-icons/icon-192x192.png',
    );
  });

  it('uses BRANDING_LOGO_URL when one is configured', () => {
    branding.BRANDING_LOGO_URL = 'https://example.com/logo.png';

    render(<CustomLogo size={40} />);

    expect(screen.getByRole('img', { name: '御风Hub' }).getAttribute('src')).toBe(
      'https://example.com/logo.png',
    );
  });

  it("keeps type='text' as plain text without an image", () => {
    const { container } = render(<CustomLogo size={40} type={'text'} />);

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('御风Hub')).toBeInTheDocument();
  });
});
