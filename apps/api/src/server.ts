import { env } from '@/env.js';
import { app } from './app.js';

const PORT = env.PORT || 8080;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
