import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import LoadingSpinner from '@/components/common/LoadingSpinner';

describe('test setup', () => {
    it('renders LoadingSpinner with the status role and the name "Loading"', () => {
        render(<LoadingSpinner />);

        expect(
            screen.getByRole('status', { name: 'Loading' })
        ).toBeInTheDocument();
    });
});
