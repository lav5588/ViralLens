import { ensureDomEnvironment } from '@/test/dom-setup';
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { THEME_STORAGE_KEY, ThemeProvider } from './theme-provider';
import { ThemeSelector } from './theme-selector';

ensureDomEnvironment();

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('dark');
  document.documentElement.style.colorScheme = '';
  window.localStorage.removeItem(THEME_STORAGE_KEY);
});

describe('ThemeSelector', () => {
  it('opens dropdown and switches between light, dark, and system themes', async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider>
        <ThemeSelector />
      </ThemeProvider>,
    );

    const trigger = screen.getByTestId('theme-selector');
    assert.equal(trigger.getAttribute('aria-expanded'), 'false');

    await user.click(trigger);
    assert.equal(trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(screen.getByTestId('theme-option-system').getAttribute('aria-checked'), 'true');

    await user.click(screen.getByTestId('theme-option-dark'));
    assert.equal(document.documentElement.classList.contains('dark'), true);
    assert.equal(window.localStorage.getItem(THEME_STORAGE_KEY), 'dark');
    assert.equal(screen.queryByTestId('theme-menu'), null);

    await user.click(trigger);
    await user.click(screen.getByTestId('theme-option-light'));
    assert.equal(document.documentElement.classList.contains('dark'), false);
    assert.equal(window.localStorage.getItem(THEME_STORAGE_KEY), 'light');

    await user.click(trigger);
    await user.click(screen.getByTestId('theme-option-system'));
    assert.equal(window.localStorage.getItem(THEME_STORAGE_KEY), 'system');
  });
});
