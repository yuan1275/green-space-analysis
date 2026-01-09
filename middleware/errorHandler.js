// 自定义错误类
class AppError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

// 404错误处理
const notFound = (req, res, next) => {
  const error = new AppError(`未找到路由: ${req.originalUrl}`, 404);
  next(error);
};

// 全局错误处理中间件
const errorHandler = (err, req, res, next) => {
  err.statusCode = err.statusCode || 500;
  err.status = err.status || 'error';

  // 开发环境：输出详细错误信息
  if (process.env.NODE_ENV === 'development') {
    res.status(err.statusCode).json({
      status: err.status,
      error: err,
      message: err.message,
      stack: err.stack
    });
  } 
  // 生产环境：输出简化错误信息
  else {
    // 操作错误：发送给客户端
    if (err.isOperational) {
      res.status(err.statusCode).json({
        status: err.status,
        message: err.message
      });
    } 
    // 编程或未知错误：不泄露细节
    else {
      console.error('ERROR 💥:', err);
      res.status(500).json({
        status: 'error',
        message: '服务器内部错误'
      });
    }
  }
};

// 异步错误处理包装器（避免try-catch）
const catchAsync = (fn) => {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
};

// 请求验证中间件
const validateRequest = (schema) => {
  return (req, res, next) => {
    const { error } = schema.validate(req.body || req.query);
    if (error) {
      return next(new AppError(`请求验证失败: ${error.details[0].message}`, 400));
    }
    next();
  };
};

module.exports = {
  AppError,
  notFound,
  errorHandler,
  catchAsync,
  validateRequest
};