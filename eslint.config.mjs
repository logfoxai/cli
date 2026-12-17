import logfox from '@logfox/eslint-config';

export default [
    ...logfox,
    {
        ignores: ['src/generated/**'],
    },
];
