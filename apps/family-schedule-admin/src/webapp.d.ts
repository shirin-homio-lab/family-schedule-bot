export {};

declare global {
  interface Window {
    WebApp?: {
      initData: string;
      initDataUnsafe?: {
        user?: { id?: number; first_name?: string };
      };
    };
  }
}
