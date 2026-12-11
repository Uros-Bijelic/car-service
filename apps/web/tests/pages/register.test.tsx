import { screen, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { renderRegisterPage } from '../helpers/render';
import { buildAuthResponse, REGISTER_URL } from '../fixtures/auth';
import { server } from '../msw/server';
import { HttpResponse, http } from 'msw';
import type { UserEvent } from '@testing-library/user-event';
import { getAccessToken } from '@/lib/apiFetch';

type RegisterValues = { username: string; email: string; password: string };

const fillAndSubmit = async (
    user: UserEvent,
    overrides: Partial<RegisterValues> = {}
) => {
    const values = {
        username: 'test-user',
        email: 'test.user@example.com',
        password: 'password123',
        ...overrides // a row's value replaces the default
    };
    await user.type(
        screen.getByRole('textbox', { name: 'Username' }),
        values.username
    );
    await user.type(
        screen.getByRole('textbox', { name: 'Email' }),
        values.email
    );
    await user.type(screen.getByLabelText('Password'), values.password);

    await user.click(screen.getByRole('button', { name: 'Register' }));
};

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
    describe('validation', () => {
        it('shows all three messages and sends nothing when the form is empty', async () => {
            const register = vi.fn(() =>
                HttpResponse.json(buildAuthResponse(), { status: 201 })
            );
            server.use(http.post(REGISTER_URL, register));
            const { user } = renderRegisterPage();

            await user.click(screen.getByRole('button', { name: 'Register' }));

            expect(
                await screen.findByText(
                    'Username must be at least 3 characters long'
                )
            ).toBeInTheDocument();

            expect(screen.getByText('Invalid email!')).toBeInTheDocument();
            expect(
                screen.getByText('Password must be at least 6 characters long!')
            ).toBeInTheDocument();

            expect(screen.getAllByRole('alert')).toHaveLength(3);

            expect(
                screen.getByRole('textbox', { name: 'Username' })
            ).toHaveAttribute('aria-invalid', 'true');
            expect(
                screen.getByRole('textbox', { name: 'Email' })
            ).toHaveAttribute('aria-invalid', 'true');
            expect(screen.getByLabelText('Password')).toHaveAttribute(
                'aria-invalid',
                'true'
            );
            expect(
                screen.getByRole('textbox', { name: 'Username' })
            ).toHaveFocus();
            expect(register).not.toHaveBeenCalled();
        });
        it.each([
            [
                'a 2-character username',
                { username: 'ab' },
                'Username must be at least 3 characters long'
            ],
            [
                'an email without a dot in the domain',
                { email: 'user@localhost' },
                'Invalid email!'
            ],
            [
                'a 5-character password',
                { password: '12345' },
                'Password must be at least 6 characters long!'
            ]
        ])(
            'shows only the message for %s',
            async (_label, overrides, message) => {
                const register = vi.fn(() =>
                    HttpResponse.json(buildAuthResponse(), { status: 201 })
                );
                server.use(http.post(REGISTER_URL, register));
                const { user } = renderRegisterPage();

                await fillAndSubmit(user, overrides);

                expect(await screen.findByRole('alert')).toHaveTextContent(
                    message
                );
                expect(screen.getAllByRole('alert')).toHaveLength(1);

                expect(register).not.toHaveBeenCalled();
            }
        );
        it('removes the username message once the user types a valid username', async () => {
            const { user } = renderRegisterPage();

            await user.click(screen.getByRole('button', { name: 'Register' }));

            expect(
                await screen.findByText(
                    'Username must be at least 3 characters long'
                )
            ).toBeInTheDocument();

            await user.type(
                screen.getByRole('textbox', { name: 'Username' }),
                'test-user'
            );
            expect(
                screen.getByRole('textbox', { name: 'Username' })
            ).toHaveAttribute('aria-invalid', 'false');
            expect(
                screen.queryByText(
                    'Username must be at least 3 characters long'
                )
            ).not.toBeInTheDocument();

            expect(screen.getByText('Invalid email!')).toBeInTheDocument();
            expect(
                screen.getByText('Password must be at least 6 characters long!')
            ).toBeInTheDocument();
        });
    });
    describe('success', () => {
        it('goes to the home page and confirms the account was created', async () => {
            server.use(
                http.post(REGISTER_URL, () => {
                    return HttpResponse.json(buildAuthResponse(), {
                        status: 201
                    });
                })
            );
            const { user } = renderRegisterPage();

            await fillAndSubmit(user);
            expect(
                await screen.findByRole('heading', { name: 'Home page stub' })
            ).toBeInTheDocument();

            expect(
                await screen.findByText('Account created successfully!')
            ).toBeInTheDocument();
        });
        it('sends one request with the username, email and password', async () => {
            let contentType: string | null = null;

            const bodies: unknown[] = [];
            server.use(
                http.post(REGISTER_URL, async ({ request }) => {
                    bodies.push(await request.json());
                    contentType = request.headers.get('Content-Type');
                    return HttpResponse.json(buildAuthResponse(), {
                        status: 201
                    });
                })
            );
            const { user } = renderRegisterPage();

            await fillAndSubmit(user);

            expect(
                await screen.findByRole('heading', { name: 'Home page stub' })
            ).toBeInTheDocument();
            expect(bodies).toEqual([
                {
                    username: 'test-user',
                    email: 'test.user@example.com',
                    password: 'password123'
                }
            ]);

            expect(contentType).toBe('application/json');
        });
        it('keeps the access token in memory and out of browser storage', async () => {
            server.use(
                http.post(REGISTER_URL, async () => {
                    return HttpResponse.json(buildAuthResponse(), {
                        status: 201
                    });
                })
            );
            const { user } = renderRegisterPage();

            await fillAndSubmit(user);

            expect(
                await screen.findByRole('heading', { name: 'Home page stub' })
            ).toBeInTheDocument();
            expect(getAccessToken()).toBe('test-access-token');
            const stored =
                JSON.stringify({ ...localStorage }) +
                JSON.stringify({ ...sessionStorage });
            expect(stored).not.toContain('test-access-token');
        });
        it('submits the form when the user presses Enter in the password field', async () => {
            const register = vi.fn(() =>
                HttpResponse.json(buildAuthResponse(), { status: 201 })
            );
            server.use(http.post(REGISTER_URL, register));

            const { user } = renderRegisterPage();

            await user.type(
                screen.getByRole('textbox', { name: 'Username' }),
                'test-user'
            );
            await user.type(
                screen.getByRole('textbox', { name: 'Email' }),
                'test.user@example.com'
            );
            await user.type(
                screen.getByLabelText('Password'),
                'password123{Enter}'
            );
            expect(
                await screen.findByRole('heading', { name: 'Home page stub' })
            ).toBeInTheDocument();
            expect(register).toHaveBeenCalledTimes(1);
        });

        it('accepts the shortest allowed username and password', async () => {
            const bodies: unknown[] = [];
            server.use(
                http.post(REGISTER_URL, async ({ request }) => {
                    bodies.push(await request.json());
                    return HttpResponse.json(buildAuthResponse(), {
                        status: 201
                    });
                })
            );
            const { user } = renderRegisterPage();
            await fillAndSubmit(user, { username: 'abc', password: '123456' });

            expect(
                await screen.findByRole('heading', { name: 'Home page stub' })
            ).toBeInTheDocument();

            expect(bodies).toEqual([
                {
                    username: 'abc',
                    email: 'test.user@example.com',
                    password: '123456'
                }
            ]);
        });
    });
    describe('pending', () => {
        it('disables the button while waiting, so the form is sent only once', async () => {
            let release!: () => void;

            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            const register = vi.fn(async () => {
                await gate;
                return HttpResponse.json(buildAuthResponse(), { status: 201 });
            });
            server.use(http.post(REGISTER_URL, register));

            const { user } = renderRegisterPage();

            const registerButton = screen.getByRole('button', {
                name: 'Register'
            });

            await fillAndSubmit(user);

            await waitFor(() => expect(registerButton).toBeDisabled());

            expect(
                within(registerButton).getByRole('status', { name: 'Loading' })
            ).toBeInTheDocument();

            await user.click(registerButton);

            await user.type(screen.getByLabelText('Password'), '{Enter}');

            release();

            expect(
                await screen.findByRole('heading', {
                    name: 'Home page stub'
                })
            ).toBeInTheDocument();
            expect(register).toHaveBeenCalledTimes(1);
        });
    });
    describe('errors', () => {
        it('shows the server message and keeps the form filled when the account exists', async () => {
            server.use(
                http.post(REGISTER_URL, () =>
                    HttpResponse.json(
                        { message: 'Account already exists' },
                        { status: 409 }
                    )
                )
            );
            const { user } = renderRegisterPage();

            await fillAndSubmit(user);

            expect(
                await screen.findByText('Account already exists')
            ).toBeInTheDocument();
            expect(
                await screen.findByRole('heading', { name: 'Register' })
            ).toBeInTheDocument();

            expect(
                screen.getByRole('textbox', { name: 'Username' })
            ).toHaveValue('test-user');
            expect(screen.getByLabelText('Password')).toHaveValue(
                'password123'
            );
            expect(screen.getByRole('textbox', { name: 'Email' })).toHaveValue(
                'test.user@example.com'
            );
            expect(
                screen.getByRole('button', { name: 'Register' })
            ).toBeEnabled();
            expect(getAccessToken()).toBeNull();
        });
        it.each([
            [
                'too many attempts',
                () =>
                    HttpResponse.json(
                        {
                            error: 'Too many login attempts. Please wait 15 minutes.'
                        },
                        { status: 429 }
                    ),
                'Too many login attempts. Please wait 15 minutes.'
            ],
            [
                'a value that is too long',
                () =>
                    HttpResponse.json(
                        { message: 'Value exceeds maximum length' },
                        { status: 422 }
                    ),
                'Value exceeds maximum length'
            ],
            [
                'a server crash',
                () =>
                    new HttpResponse('Internal Server Error', { status: 500 }),
                'Something went wrong!'
            ]
        ])('shows a message for %s', async (_label, answer, message) => {
            server.use(http.post(REGISTER_URL, answer));

            const { user } = renderRegisterPage();

            await fillAndSubmit(user);

            expect(await screen.findByText(message)).toBeInTheDocument();
        });
        it('lets the user change a taken email and register', async () => {
            const emails: string[] = [];

            server.use(
                http.post(REGISTER_URL, async ({ request }) => {
                    const body = (await request.json()) as RegisterValues;
                    emails.push(body.email);

                    if (body.email === 'taken@example.com') {
                        return HttpResponse.json(
                            { message: 'Account already exists' },
                            { status: 409 }
                        );
                    }
                    return HttpResponse.json(buildAuthResponse(), {
                        status: 201
                    });
                })
            );
            const { user } = renderRegisterPage();

            await fillAndSubmit(user, { email: 'taken@example.com' });

            expect(
                await screen.findByText('Account already exists')
            ).toBeInTheDocument();

            await user.clear(screen.getByRole('textbox', { name: 'Email' }));
            await user.type(
                screen.getByRole('textbox', { name: 'Email' }),
                'test.user@example.com'
            );

            await user.click(screen.getByRole('button', { name: 'Register' }));

            expect(
                await screen.findByRole('heading', { name: 'Home page stub' })
            ).toBeInTheDocument();

            expect(emails).toEqual([
                'taken@example.com',
                'test.user@example.com'
            ]);
        });
    });

    describe('known gaps', () => {
        it.todo('shows "Invalid email!" for an address the browser rejects');
        it.todo('shows a friendly message when the network fails');
        it.todo('rejects a username of only spaces before sending it');
        it.todo(
            'shows a field error for a username over 50 characters before sending it'
        );
    });
});
