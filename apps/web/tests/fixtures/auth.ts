const apiUrl = (path: string) => `${import.meta.env.VITE_BASE_API_URL}${path}`;

export const REGISTER_URL = apiUrl('/api/auth/register');
export const REFRESH_URL = apiUrl('/api/auth/refresh-token');

export const buildAuthResponse = () => ({
    user: {
        id: '6f1c1f9e-3f0a-4c55-9a43-2b4d9a8f0c11',
        username: 'test-user',
        email: 'test.user@example.com',
        firstName: null,
        lastName: null,
        phone: null,
        role: 'customer',
        createdAt: '2026-12-06T10:00:00.000Z',
        updatedAt: '2026-12-06T10:00:00.000Z'
    },
    accessToken: 'test-access-token'
});
