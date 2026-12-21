import type { EnvVariables } from '@/env.d'

/** Переменные конфигурации */
export interface IConfig extends EnvVariables {
    /** Custom variables for the application */
}


export const config: IConfig = {
    /** Quasar variables */
    DEV: process.env.DEV!,
    PROD: process.env.PROD!,
    MODE: process.env.MODE!,  // spa, pwa, ...

    /** Environment variables */
    BACKEND_API_PATH: process.env.BACKEND_API_PATH!,
    BACKEND_DEV_HOSTNAME: process.env.BACKEND_DEV_HOSTNAME!,
    BACKEND_DEV_PORT: process.env.BACKEND_DEV_PORT!,
    FRONTEND_DEV_PORT: process.env.FRONTEND_DEV_PORT!,
    COUCHDB_DEV_PORT: process.env.COUCHDB_DEV_PORT!,
} as const;
