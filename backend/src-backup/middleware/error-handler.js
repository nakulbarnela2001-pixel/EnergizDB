function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  const uploadErrors = {
    LIMIT_FILE_SIZE: { status: 413, message: 'The file exceeds the 15 MB upload limit.' },
    LIMIT_FILE_COUNT: { status: 400, message: 'Upload one file at a time.' },
    LIMIT_UNEXPECTED_FILE: { status: 400, message: 'Upload the file using the expected file field.' }
  };
  const uploadError = uploadErrors[error.code];
  const status = uploadError?.status || Number(error.statusCode) || 500;
  if (status >= 500) console.error('Request failed:', error.message);
  res.status(status).json({
    error: uploadError?.message || (status >= 500 ? 'The request could not be completed.' : error.message)
  });
}

module.exports = errorHandler;
