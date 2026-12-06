import { screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { renderRegisterPage } from '../helpers/render';

describe('Register page', () => {
    describe('render', () => {
        it('shows the username, email and password fields and the register button', () => {
            renderRegisterPage();

            expect(
                screen.getByRole('heading', { name: 'Register' })
            ).toBeInTheDocument();
            expect(
                screen.getByRole('textbox', { name: 'Username' })
            ).toBeInTheDocument();
            expect(
                screen.getByRole('textbox', { name: 'Email' })
            ).toBeInTheDocument();
            expect(screen.getByLabelText('Password')).toHaveAttribute(
                'type',
                'password'
            );
            expect(
                screen.getByRole('button', { name: 'Register' })
            ).toBeEnabled();
        });

        it('opens the login page when the user clicks the login link', async () => {
            const { user } = renderRegisterPage();

            await user.click(
                screen.getByRole('link', {
                    name: 'Have an account? Go to Login page.'
                })
            );

            expect(
                await screen.findByRole('heading', { name: 'Login page stub' })
            ).toBeInTheDocument();
        });
    });
});
