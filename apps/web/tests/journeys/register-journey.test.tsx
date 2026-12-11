import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import AppProviders from '@/providers/Providers';
import { server } from '../msw/server';
import { buildAuthResponse, REFRESH_URL, REGISTER_URL } from '../fixtures/auth';

describe('register journey', () => {
    it('lets a new visitor create an account and reach Home', async () => {
        server.use(
            http.post(REFRESH_URL, () => {
                return HttpResponse.json(
                    { message: 'Refresh token is missing' },
                    { status: 401 }
                );
            }),
            http.post(REGISTER_URL, () => {
                return HttpResponse.json(buildAuthResponse(), { status: 201 });
            })
        );

        const user = userEvent.setup();
        render(<AppProviders />);

        const link = await screen.findByRole('link', {
            name: "Don't have an account? Register now."
        });
        await user.click(link);

        const username = await screen.findByRole('textbox', {
            name: 'Username'
        });
        const password = await screen.findByLabelText('Password');
        const email = await screen.findByRole('textbox', { name: 'Email' });

        await user.type(username, 'test-user');
        await user.type(password, 'password123');
        await user.type(email, 'test.user@example.com');

        await user.click(screen.getByRole('button', { name: 'Register' }));

        await waitFor(() => {
            expect(
                screen.getByRole('heading', { name: 'Home Page' })
            ).toBeInTheDocument();
            expect(
                screen.getByRole('button', { name: 'Open menu' })
            ).toBeInTheDocument();
        });
    });
    describe('known gaps', () => {
        it.todo('never passes through /login after register');
    });
});
