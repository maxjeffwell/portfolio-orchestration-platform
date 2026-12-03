import jwt from 'jsonwebtoken';
import logger from '../utils/logger.js';
import { JWT_SECRET, JWT_EXPIRES_IN } from '../config/jwt.js';

export const generateToken = (payload) => {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
};

export const verifyToken = (token) => {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (error) {
    return null;
  }
};

export const authMiddleware = (req, res, next) => {
  try {
    // Get token from Authorization header
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: 'No token provided',
      });
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix
    const decoded = verifyToken(token);

    if (!decoded) {
      return res.status(401).json({
        success: false,
        error: 'Invalid or expired token',
      });
    }

    // Attach user info to request
    req.user = decoded;
    next();
  } catch (error) {
    logger.error('Auth middleware error:', error);
    res.status(500).json({
      success: false,
      error: 'Authentication error',
    });
  }
};

// Optional middleware that doesn't fail if no token
export const optionalAuth = (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      const decoded = verifyToken(token);
      if (decoded) {
        req.user = decoded;
      }
    }

    next();
  } catch (error) {
    logger.error('Optional auth error:', error);
    next();
  }
};

/**
 * Socket.IO counterpart of authMiddleware (2026-12-03).
 *
 * The socket pushes the same data the protected REST routes return (pods, deployments,
 * metrics, notifications), so a connection needs the same token. The dashboard sends it in the
 * handshake (`auth: { token }`, see dashboard/src/services/socketService.js); a Bearer header
 * is accepted too. Without a valid token the connection is refused before any handler runs.
 *
 * Usage: io.use(socketAuthMiddleware) before io.on('connection', ...).
 */
export const socketAuthMiddleware = (socket, next) => {
  try {
    const handshake = socket.handshake || {};
    let token = handshake.auth?.token;
    const header = handshake.headers?.authorization;
    if (!token && typeof header === 'string' && header.startsWith('Bearer ')) {
      token = header.substring(7);
    }
    const decoded = typeof token === 'string' && token ? verifyToken(token) : null;
    if (!decoded) {
      return next(new Error('Unauthorized'));
    }
    socket.user = decoded;
    return next();
  } catch (error) {
    logger.error('Socket auth error:', error);
    return next(new Error('Unauthorized'));
  }
};
