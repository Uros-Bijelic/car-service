import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { queryClient } from '@/lib/query-client';
import { Toaster } from '@/components/ui/sonner';
import Register from '@/pages/Register';

export const renderRegisterPage = () => {
    const router = createMemoryRouter(
        [
            {
                path: '/register',
                element: <Register />
            },
            {
                path: '/',
                element: <h1>Home page stub</h1>
            },
            {
                path: '/login',
                element: <h1>Login page stub</h1>
            }
        ],
        { initialEntries: ['/register'] }
    );

    const user = userEvent.setup();

    render(
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
            <Toaster />
        </QueryClientProvider>
    );

    return { user };
};
