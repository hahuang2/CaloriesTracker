import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import fc from 'fast-check';
import App from '../App';

describe('Frontend - Test Setup', () => {
  it('should render without crashing', () => {
    render(<App />);
    // When no session token exists, the app redirects to login
    expect(screen.getByRole('heading', { name: /log in/i })).toBeInTheDocument();
  });

  it('should have access to fast-check', () => {
    fc.assert(
      fc.property(fc.integer(), (n) => {
        return typeof n === 'number';
      })
    );
  });
});
