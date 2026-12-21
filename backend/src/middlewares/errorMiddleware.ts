import type { Request, Response, NextFunction } from 'express';

// middleware/errorHandler.js
export function errorHandler(err: any, req: Request, res: Response, next: NextFunction) {
    console.error("❌ Error:", err.stack || err.message);
  
    const statusCode = err.statusCode || err.status || 500;
  
    res.status(statusCode).json({
      success: false,
      // Details of an unexpected failure stay in the server log
      message: statusCode < 500 ? err.message : "Internal Server Error",
      stack: process.env.NODE_ENV === "development" ? err.stack : undefined,
    });
  }
  