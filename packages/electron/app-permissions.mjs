const isCameraRequest = (permission, details) => (
  permission === 'media' && (details?.mediaTypes?.includes('video') === true || details?.mediaType === 'video')
);

export const keepCameraFromAppWindows = ({ session, log }) => {
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (isCameraRequest(permission, details)) log.info('[electron] app window denied a camera request');
    callback(!isCameraRequest(permission, details));
  });
  session.setPermissionCheckHandler((_contents, permission, _requestingOrigin, details) => !isCameraRequest(permission, details));
};
