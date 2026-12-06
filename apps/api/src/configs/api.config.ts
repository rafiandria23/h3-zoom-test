import _ from 'lodash';
import { registerAs } from '@nestjs/config';

import { RADIX } from '../modules/common/common.constant';

export const apiConfig = registerAs('api', () => {
  const host = _.get(process, 'env.API_HOST', '127.0.0.1');

  const port = Number.parseInt(_.get(process, 'env.API_PORT', '3000'), RADIX);
  if (Number.isNaN(port)) {
    throw new TypeError('Invalid API_PORT');
  }

  const webScheme = _.get(process, 'env.WEB_SCHEME', 'http');

  const webHost = _.get(process, 'env.WEB_HOST', '127.0.0.1');

  const webPort = Number.parseInt(
    _.get(process, 'env.WEB_PORT', '4000'),
    RADIX,
  );
  if (Number.isNaN(webPort)) {
    throw new TypeError('Invalid WEB_PORT');
  }

  const webUrl = `${webScheme}://${webHost}:${webPort}`;

  // Proxy hops in front of the API (an ALB is 1, CloudFront + ALB is 2), so
  // `request.ip` (the rate-limit key) is the client, not the last proxy. 0
  // ignores X-Forwarded-For, which a client could otherwise spoof.
  const trustProxy = Number.parseInt(
    _.get(process, 'env.API_TRUST_PROXY', '0'),
    RADIX,
  );
  if (Number.isNaN(trustProxy) || trustProxy < 0) {
    throw new TypeError('Invalid API_TRUST_PROXY');
  }

  return {
    host,
    port,
    webScheme,
    webHost,
    webPort,
    webUrl,
    trustProxy,
  };
});
