import { useEffect, useState } from 'react';
import api from '@/lib/api';

/** Which optional sign-in features this deployment has keys for. */
export function useAuthFeatures() {
  const [features, setFeatures] = useState({ google: false, email: false });
  useEffect(() => {
    api.get('/auth/features').then((res) => setFeatures(res.data)).catch(() => undefined);
  }, []);
  return features;
}
