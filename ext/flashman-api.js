/*
The scripts in this directory are loaded by genieacs along with the provision
script. Configure genieacs' cwmp server parameter EXT_DIR to the following:
"path/to/flashman/controllers/external-genieacs"
*/
/**
 * This file includes functions to handle the interact with GenieACS and
 * Flashman. Be aware that those functions might be accessible for Flashman
 * in a Docker environment.
 * @namespace controllers/external-genieacs/devices-api
 */

// ***** WARNING!!! *****
// DO NOT CHANGE THIS VARIABLE WITHOUT ALSO CHANGING THE COMMAND THAT ALTERS IT
// IN CONTROLLERS/UPDATE_FLASHMAN.JS! THIS LINE IS ALTERED AUTOMATICALLY WHEN
// FLASHMAN IS RESTARTED FOR ANY REASON
const INSTANCES_COUNT = 1;
/* This file is called by genieacs-cwmp, so need to set FLM_WEB_PORT in
 environment.genieacs.json or in shell environment with the same value
 that is in environment.config.json */
const FLASHMAN_PORT = (process.env.FLM_WEB_PORT || 8000);
const API_URL =
  'http://' + (process.env.FLM_WEB_HOST || 'localhost') + ':$PORT/acs/';
const REDIS_CONNECTION_URL =
  (process.env.GENIEACS_REDIS_CONNECTION_URL || 'redis://redis:6379');
const CUSTOM_SCRIPT_EVENTS_REDIS_PREFIX = 'flashman:customScriptEvents:';

const request = require('request');
const redis = require('redis');

let redisClient;
const connectRedis = function() {
  // Reuse the client only if it exists and its connection is still open,
  // otherwise recreate it (a closed client would make commands throw
  // "The client is closed")
  if (redisClient && redisClient.isOpen) {
    return Promise.resolve(redisClient);
  }
  redisClient = redis.createClient({
    url: REDIS_CONNECTION_URL,
    socket: {
      reconnectStrategy: (retries) => {
        // Give up after 2 attempts so callers fail fast and fall back
        return retries < 2 ? 100 : false;
      },
    },
  });
  return new Promise((resolve, reject) => {
    redisClient.connect().then(() => {
      console.log('Successfully connected to Redis');
      resolve(redisClient);
    }).catch((err) => {
      console.error('Error on connecting to Redis: ' + err);
      // Reset so the next call tries a fresh connection instead of
      // returning a closed client
      redisClient = undefined;
      reject(err);
    });
  });
}

let cacheDeviceFieldsIDX = '';
let cacheDeviceFieldsDATA = {};
const getDeviceFields = async function(args, callback) {
  let params = null;
  let callidx = 0;

  // If callback not defined, define a simple one
  if (!callback) {
    callback = (arg1, arg2) => {
      return arg2;
    };
  }

  try {
    callidx = args[1];
    params = JSON.parse(args[0]);
  } catch (error) {
    return callback(null, {
      success: false,
      message: 'Error parsing params JSON',
      reason: 'params-json-parse',
    });
  }

  // Avoid call to flashman twice from provision
  if (cacheDeviceFieldsIDX === callidx) {
    return callback(null, cacheDeviceFieldsDATA);
  }

  if (!params || !params.oui || !params.model) {
    cacheDeviceFieldsIDX = callidx;
    cacheDeviceFieldsDATA = {
      success: false,
      message: 'Incomplete arguments',
      reason: 'incomplete-params',
    };
    return callback(null, cacheDeviceFieldsDATA);
  }

  let flashRes = await sendFlashmanRequest('POST', 'device/inform', params);
  if (!flashRes['success'] ||
      Object.prototype.hasOwnProperty.call(flashRes, 'measure')) {
    cacheDeviceFieldsIDX = callidx;
    cacheDeviceFieldsDATA = flashRes;
    return callback(null, cacheDeviceFieldsDATA);
  }

  cacheDeviceFieldsIDX = callidx;
  cacheDeviceFieldsDATA = {
    success: true,
    fields: flashRes.data.fields,
    measure: flashRes.data.measure,
    commands: flashRes.data.commands,
    blockedDevices: flashRes.data.blockedDevices,
    forceUpdate: flashRes.data.forceUpdate,
    bootstrapCheckValue: flashRes.data.bootstrapCheckValue,
    permissions: flashRes.data.permissions,
    doSyncIfNoBootstrap: flashRes.data.doSyncIfNoBootstrap,
    shouldRunRegularProvision: flashRes.data.shouldRunRegularProvision,
    shouldRunBootstrapSync: flashRes.data.shouldRunBootstrapSync,
    executeConfigFile: flashRes.data.executeConfigFile,
    configFilename: flashRes.data.configFilename,
  };
  callback(null, cacheDeviceFieldsDATA);
};

let doFlashmanSyncIDX = '';
let doFlashmanSyncDATA = {};
const doFlashmanSync = async function(args, callback) {
  let params = null;
  let callidx = 0;

  // If callback not defined, define a simple one
  if (!callback) {
    callback = (arg1, arg2) => {
      return arg2;
    };
  }

  try {
    callidx = args[1];
    params = JSON.parse(args[0]);
  } catch (error) {
    return callback(null, {
      success: false,
      message: 'Error parsing params JSON',
      reason: 'params-json-parse',
    });
  }

  // Avoid call to flashman twice from provision
  if (doFlashmanSyncIDX === callidx) {
    return callback(null, doFlashmanSyncDATA);
  }

  if (!params || !params.acs_id) {
    doFlashmanSyncIDX = callidx;
    doFlashmanSyncDATA = {
      success: false,
      message: 'Incomplete arguments',
      reason: 'incomplete-params',
    };
    return callback(null, doFlashmanSyncDATA);
  }

  let flashRes = await sendFlashmanRequest('POST', 'device/boot-syn', params);
  doFlashmanSyncIDX = callidx;
  doFlashmanSyncDATA = flashRes;
  callback(null, doFlashmanSyncDATA);
};


let cacheDeviceModelFieldsIDX = '';
let cacheDeviceModelFieldsDATA = {};
const getDeviceModelFields = async function(args, callback) {
  let params = null;
  let callidx = 0;

  // If callback not defined, define a simple one
  if (!callback) {
    callback = (arg1, arg2) => {
      return arg2;
    };
  }

  try {
    callidx = args[1];
    params = JSON.parse(args[0]);
  } catch (error) {
    return callback(null, {
      success: false,
      message: 'Incomplete arguments',
    });
  }

  // Avoid call to flashman twice from provision
  if (cacheDeviceModelFieldsIDX === callidx) {
    return callback(null, cacheDeviceModelFieldsDATA);
  }

  if (!params || !params.oui || !params.model) {
    cacheDeviceModelFieldsIDX = callidx;
    cacheDeviceModelFieldsDATA = {
      success: false,
      message: 'Incomplete arguments',
    };
    return callback(null, cacheDeviceModelFieldsDATA);
  }

  const fieldsResult = await sendFlashmanRequest(
    'GET',
    `oui/${encodeURIComponent(params.oui)}/` +
    `model/${encodeURIComponent(params.model)}/` +
    `model-name/${encodeURIComponent(params.modelName)}/` +
    `hardware/${encodeURIComponent(params.hardwareVersion)}/` +
    `firmware/${encodeURIComponent(params.firmwareVersion)}/` +
    `tr-type/${encodeURIComponent(params.trType)}/` +
    'model-fields',
    {},
  );
  if (
    !fieldsResult['success'] || !fieldsResult.data || !fieldsResult.data.fields
  ) {
    cacheDeviceModelFieldsIDX = callidx;
    cacheDeviceModelFieldsDATA = fieldsResult;
    return callback(null, cacheDeviceModelFieldsDATA);
  }

  cacheDeviceModelFieldsIDX = callidx;
  cacheDeviceModelFieldsDATA = {
    success: true,
    fields: fieldsResult.data.fields,
  };
  callback(null, cacheDeviceModelFieldsDATA);
};


let cacheCheckNeedConfigurationFileIDX = '';
let cacheCheckNeedConfigurationFileDATA = {};
/**
 * Calls Flashman to check if the device needs a configuration file.
 *
 * @param {array<object|string>} args - Array of objects with the arguments.
 * @param {function|undefined} callback - Callback function.
 *
 * @return {any} - The result of the callback called with the result of what
 * Flashman returns after the call or an object with success and message.
 */
const checkNeedConfigurationFile = async function(args, callback) {
  let params;
  let callidx = 0;

  // If callback not defined, define a simple one
  if (!callback) {
    callback = (_arg1, arg2) => {
      return arg2;
    };
  }

  // Try to parse the arguments
  try {
    params = JSON.parse(args[0]);
    callidx = args[1];
  } catch (error) {
    const toReturn = {
      success: false,
      message: 'Invalid JSON',
    };
    return callback(null, toReturn);
  }

  // Avoid call to flashman twice from provision, check if data is valid
  if (
    cacheCheckNeedConfigurationFileIDX === callidx &&
    cacheCheckNeedConfigurationFileDATA &&
    cacheCheckNeedConfigurationFileDATA.message
  ) {
    return callback(null, cacheCheckNeedConfigurationFileDATA);
  }

  // Check if params is valid
  if (!params || !params.oui || !params.model) {
    const toReturn = {
      success: false,
      message: 'Incomplete arguments',
    };
    return callback(null, toReturn);
  }

  // Call Flashman
  let response = await sendFlashmanRequest(
    'POST', 'device/checkConfigurationFile', params,
  );

  if (!response || !response.data) {
    cacheCheckNeedConfigurationFileIDX = callidx;
    cacheCheckNeedConfigurationFileDATA = {
      success: false,
      message: 'Error contacting Flashman',
      shouldRunRegularProvision: false,
      configFilename: '',
      checkWan: false,
      executeConfigFile: false,
    };
    return callback(null, cacheCheckNeedConfigurationFileDATA);
  }

  cacheCheckNeedConfigurationFileIDX = callidx;
  cacheCheckNeedConfigurationFileDATA = {
    success: true,
    message: 'OK',
    shouldRunRegularProvision: response.data.shouldRunRegularProvision,
    configFilename: response.data.configFilename,
    executeConfigFile: response.data.executeConfigFile,
    checkWan: response.data.checkWan,
  };
  return callback(null, cacheCheckNeedConfigurationFileDATA);
};


let cacheCheckNeedConfigurationFileOnWANIDX = '';
let cacheCheckNeedConfigurationFileOnWANDATA = {};
/**
 * Calls Flashman to check if the device needs a configuration file based on WAN
 * changes.
 *
 * @param {array<object|string>} args - Array of objects with the arguments.
 * @param {function|undefined} callback - Callback function.
 *
 * @return {any} - The result of the callback called with the result of what
 * Flashman returns after the call or an object with success and message.
 */
const checkNeedConfigurationFileOnWAN = async function(args, callback) {
  let params;
  let callidx = 0;

  // If callback not defined, define a simple one
  if (!callback) {
    callback = (_arg1, arg2) => {
      return arg2;
    };
  }

  // Try to parse the arguments
  try {
    params = JSON.parse(args[0]);
    callidx = args[1];
  } catch (error) {
    const toReturn = {
      success: false,
      message: 'Invalid JSON',
    };
    return callback(null, toReturn);
  }

  // Avoid call to flashman twice from provision, check if data is valid
  if (
    cacheCheckNeedConfigurationFileOnWANIDX === callidx &&
    cacheCheckNeedConfigurationFileOnWANDATA &&
    cacheCheckNeedConfigurationFileOnWANDATA.message
  ) {
    return callback(null, cacheCheckNeedConfigurationFileOnWANDATA);
  }

  // Check if params is valid
  if (!params || !params.oui || !params.model) {
    const toReturn = {
      success: false,
      message: 'Incomplete arguments',
    };
    return callback(null, toReturn);
  }

  // Call Flashman
  let response = await sendFlashmanRequest(
    'POST', 'device/checkConfigurationFileOnWAN', params,
  );

  if (!response || !response.data) {
    cacheCheckNeedConfigurationFileOnWANIDX = callidx;
    cacheCheckNeedConfigurationFileOnWANDATA = {
      success: false,
      message: 'Error contacting Flashman',
      executeConfigFile: false,
    };
    return callback(null, cacheCheckNeedConfigurationFileOnWANDATA);
  }

  cacheCheckNeedConfigurationFileOnWANIDX = callidx;
  cacheCheckNeedConfigurationFileOnWANDATA = {
    success: true,
    message: 'OK',
    executeConfigFile: response.data.executeConfigFile,
  };
  return callback(null, cacheCheckNeedConfigurationFileOnWANDATA);
};


const computeFlashmanUrl = function(shareLoad=true) {
  let url = API_URL;
  let numInstances = INSTANCES_COUNT;
  // Only used at scenarios where Flashman was installed directly on a host
  // without docker and with more than 1 vCPU
  if (shareLoad && numInstances > 1) {
    // More than 1 instance - share load between instances 1 and N-1
    // We ignore instance 0 for the same reason we ignore it for router syn
    // Instance 0 will be at port FLASHMAN_PORT, instance i will be at
    // FLASHMAN_PORT+i
    let target = Math.floor(Math.random()*(numInstances-1)) + FLASHMAN_PORT + 1;
    url = url.replace('$PORT', target.toString());
  } else {
    // Only 1 instance - force on instance 0
    url = url.replace('$PORT', FLASHMAN_PORT.toString());
  }
  return url;
};

const sendFlashmanRequest = function(method, route, params, shareLoad=true) {
  return new Promise((resolve, reject)=>{
    let url = computeFlashmanUrl(shareLoad);
    request({
      url: url + route,
      method: method,
      json: params,
      headers: {
        'X-Anlix-Sec': process.env.FLM_COMPANY_SECRET,
      },
    },
    function(error, response, body) {
      if (error) {
        return resolve({
          success: false,
          reason: 'flashman-contact',
          message: 'Error contacting Flashman',
        });
      }
      if (response.statusCode === 200) {
        if (body.success) {
          return resolve({success: true, data: body});
        } else if (body.message) {
          return resolve({
            success: false,
            reason: (body.reason) ? body.reason : 'flashman-error',
            message: body.message,
          });
        } else {
          return resolve({
            success: false,
            reason: (body.reason) ? body.reason : 'flashman-error',
            message: (body.message) ? body.message : 'Flashman internal error',
          });
        }
      } else {
        return resolve({
          success: false,
          reason: (body.reason) ? body.reason : 'flashman-error',
          message: (body.message) ? body.message : 'Error in Flashman request',
        });
      }
    });
  });
};

let cacheSyncDeviceIDX = '';
let cacheSyncDeviceDATA = {};
const syncDeviceData = async function(args, callback) {
  let params;
  let callidx;

  try {
    callidx = args[1];
    params = JSON.parse(args[0]);
  } catch (error) {
    return callback(null, {
      success: false,
      reason: 'params-json-parse',
      message: 'Error parsing params JSON',
    });
  }

  // Avoid call to flashman twice from provision
  if (cacheSyncDeviceIDX === callidx) {
    return callback(null, cacheSyncDeviceDATA);
  }

  if (!params || !params.data || !params.acs_id) {
    cacheSyncDeviceIDX = callidx;
    cacheSyncDeviceDATA = {
      success: false,
      reason: 'incomplete-params',
      message: 'Incomplete arguments',
    };
    return callback(null, cacheSyncDeviceDATA);
  }
  let result = await sendFlashmanRequest('POST', 'device/syn', params);
  cacheSyncDeviceIDX = callidx;
  cacheSyncDeviceDATA = result;
  callback(null, cacheSyncDeviceDATA);
};

const syncDeviceDiagnostics = async function(args, callback) {
  let params = JSON.parse(args[0]);

  if (!params || !params.acs_id) {
    return callback(null, {
      success: false,
      message: 'Incomplete arguments',
    });
  }
  let result = await sendFlashmanRequest(
    'POST', 'receive/diagnostic', params, false,
  );
  callback(null, result);
};

let cacheDeleteTaskCallbackIDX = '';
let cacheDeleteTaskCallbackDATA = {};
const deleteTaskCallbacks = async function(args, callback) {
  let params = JSON.parse(args[0]);
  let callidx = args[1];

  // Avoid call to flashman twice from provision
  if (cacheDeleteTaskCallbackIDX === callidx) {
    return callback(null, cacheDeleteTaskCallbackDATA);
  }

  if (!params || !params.acs_id) {
    cacheDeleteTaskCallbackIDX = callidx;
    cacheDeleteTaskCallbackDATA = {
      success: false,
      message: 'Incomplete arguments',
    };
    return callback(null, cacheDeleteTaskCallbackDATA);
  }

  // Send an empty body because request is dumb and won't interpret result body
  // as json unless you sent a json yourself
  let result = await sendFlashmanRequest(
    'DELETE', `device/${encodeURIComponent(params.acs_id)}/taskCallbacks`, {},
  );
  cacheDeleteTaskCallbackIDX = callidx;
  cacheDeleteTaskCallbackDATA = result;
  callback(null, cacheDeleteTaskCallbackDATA);
};

let cacheGetMultiLanProvisionIDX = '';
let cacheGetMultiLanProvisionDATA = {};
const getMultiLanProvision = async function(args, callback) {
  let params = null;
  const callidx = args[1];

  try {
    params = JSON.parse(args[0]);
  } catch (error) {
    return callback(null, 0);
  }
  let routerid = params.routerid;

  // Avoid call to flashman twice from provision
  if (cacheGetMultiLanProvisionIDX === callidx) {
    return callback(null, cacheGetMultiLanProvisionDATA);
  }

  const result = await sendFlashmanRequest(
    'GET',
    `model/${encodeURIComponent(routerid.model)}/` +
    `model-name/${encodeURIComponent(routerid.modelName)}/` +
    `hardware/${encodeURIComponent(routerid.hardwareVersion)}/` +
    `firmware/${encodeURIComponent(routerid.firmwareVersion)}/` +
    `tr-type/${encodeURIComponent(routerid.trType)}/` +
    'lan-index',
    {
      requests: params.requests,
      associations: params.associations,
    },
  );

  let index = 0;
  if (result && result.success && result.data && result.data.index) {
    index = result.data.index;
  }

  cacheGetMultiLanProvisionIDX = callidx;
  cacheGetMultiLanProvisionDATA = index;
  callback(null, index);
};

const getWan = async function(
  args,
  callback,
  route,
  responseProperty,
  cache,
) {
  const acsID = args[0];
  const callidx = args[1];

  if (cache.idx === callidx) {
    return callback(null, cache.data);
  }

  const result = await sendFlashmanRequest(
    'GET',
    `acs-id/${encodeURIComponent(acsID)}/${route}`,
    {},
  );

  let wanPath = '';
  if (result && result.success && result.data && result.data[responseProperty]) {
    wanPath = result.data[responseProperty];
  }

  cache.idx = callidx;
  cache.data = {[responseProperty]: wanPath};
  callback(null, cache.data);
};

let cacheGetChosenWanIDX = '';
let cacheGetChosenWanDATA = {};
let cacheGetTr069WanIDX = '';
let cacheGetTr069WanDATA = {};

const getChosenWan = function(args, callback) {
  return getWan(
    args,
    callback,
    'wan-chosen',
    'wanChosenPath',
    {
      get idx() {
        return cacheGetChosenWanIDX;
      },
      set idx(value) {
        cacheGetChosenWanIDX = value;
      },
      get data() {
        return cacheGetChosenWanDATA;
      },
      set data(value) {
        cacheGetChosenWanDATA = value;
      },
    },
  );
};

const getTr069Wan = async function(args, callback) {
  return getWan(
    args,
    callback,
    'wan-tr069',
    'tr069WanPath',
    {
      get idx() {
        return cacheGetTr069WanIDX;
      },
      set idx(value) {
        cacheGetTr069WanIDX = value;
      },
      get data() {
        return cacheGetTr069WanDATA;
      },
      set data(value) {
        cacheGetTr069WanDATA = value;
      },
    },
  );
};

let cacheGetMACFieldIDX = '';
let cacheGetMACFieldDATA = {};
/**
 * Calls Flashman to get the MAC field of a device.
 *
 * @param {array<object|string>} args - Array of objects with the arguments.
 * @param {function|undefined} callback - Callback function.
 *
 * @return {any} - The result of the callback called with the result of what
 * Flashman returns after the call or an object with success and message.
 */
const getMACField = async function(args, callback) {
  let params;
  let callidx = 0;

  // If callback not defined, define a simple one
  if (!callback) {
    callback = (_arg1, arg2) => {
      return arg2;
    };
  }

  // Try to parse the arguments
  try {
    params = JSON.parse(args[0]);
    callidx = args[1];
  } catch (error) {
    const toReturn = {
      success: false,
      message: 'Invalid JSON',
    };
    return callback(null, toReturn);
  }

  // Avoid call to flashman twice from provision, check if data is valid
  if (
    cacheGetMACFieldIDX === callidx &&
    cacheGetMACFieldDATA &&
    cacheGetMACFieldDATA.message
  ) {
    return callback(null, cacheGetMACFieldDATA);
  }

  // Check if params is valid
  if (!params || !params.oui || !params.model) {
    const toReturn = {
      success: false,
      message: 'Incomplete arguments',
    };
    return callback(null, toReturn);
  }

  // Call Flashman
  let response = await sendFlashmanRequest(
    'GET', 'device/mac', params,
  );

  if (!response || !response.data) {
    cacheGetMACFieldIDX = callidx;
    cacheGetMACFieldDATA = {
      success: false,
      message: 'Error contacting Flashman',
      macField: null,
    };
    return callback(null, cacheGetMACFieldDATA);
  }

  cacheGetMACFieldIDX = callidx;
  cacheGetMACFieldDATA = {
    success: true,
    message: 'OK',
    macField: response.data.macField,
  };
  return callback(null, cacheGetMACFieldDATA);
};

let cacheGetFirmwareFileIDX = '';
let cacheGetFirmwareFileDATA = {};
/**
 * Calls Flashman to get the firmware name of a device.
 *
 * @param {array<object|string>} args - Array of objects with the arguments.
 * @param {function|undefined} callback - Callback function.
 *
 * @return {any} - The result of the callback called with the result of what
 * Flashman returns after the call or an object with success and message.
 */
const getFirmwareFile = async function(args, callback) {
  let params;
  let callidx = 0;

  // If callback not defined, define a simple one
  if (!callback) {
    callback = (_arg1, arg2) => {
      return arg2;
    };
  }

  // Try to parse the arguments
  try {
    params = JSON.parse(args[0]);
    callidx = args[1];
  } catch (error) {
    const toReturn = {
      success: false,
      message: 'Invalid JSON',
    };
    return callback(null, toReturn);
  }

  // Avoid call to flashman twice from provision, check if data is valid
  if (
    cacheGetFirmwareFileIDX === callidx &&
    cacheGetFirmwareFileDATA &&
    cacheGetFirmwareFileDATA.message
  ) {
    return callback(null, cacheGetFirmwareFileDATA);
  }

  // Check if params is valid
  if (!params || !params.productClass || !params.version || !params.acsId) {
    const toReturn = {
      success: false,
      message: 'Incomplete arguments',
    };
    return callback(null, toReturn);
  }

  // Call Flashman
  let response = await sendFlashmanRequest(
    'GET',
    `product-class/${encodeURIComponent(params.productClass)}/version/` +
      `${encodeURIComponent(params.version)}/firmware`,
    {},
  );

  if (!response || !response.data) {
    cacheGetFirmwareFileIDX = callidx;
    cacheGetFirmwareFileDATA = {
      success: false,
      message: 'Error contacting Flashman',
      filename: null,
    };
    return callback(null, cacheGetFirmwareFileDATA);
  }

  cacheGetFirmwareFileIDX = callidx;
  cacheGetFirmwareFileDATA = {
    success: true,
    message: 'OK',
    filename: response.data.filename,
  };
  return callback(null, cacheGetFirmwareFileDATA);
};

let cacheGetNextFirmwareVersionIDX = '';
let cacheGetNextFirmwareVersionDATA = {};
/**
 * Calls Flashman to get the next firmware version for a device, based on the
 * version it is currently running.
 *
 * Firmwares form an upgrade chain per vendor/model through the `next_version`
 * pointer, so a CPE several versions behind is upgraded one step at a time.
 *
 * @param {array<object|string>} args - Array of objects with the arguments.
 * @param {function|undefined} callback - Callback function.
 *
 * @return {any} - The result of the callback called with the result of what
 * Flashman returns after the call or an object with success and message.
 */
const getNextFirmwareVersion = async function(args, callback) {
  let params;
  let callidx = 0;

  // If callback not defined, define a simple one
  if (!callback) {
    callback = (_arg1, arg2) => {
      return arg2;
    };
  }

  // Try to parse the arguments
  try {
    params = JSON.parse(args[0]);
    callidx = args[1];
  } catch (error) {
    const toReturn = {
      success: false,
      message: 'Invalid JSON',
      version: null,
      filename: null,
    };
    return callback(null, toReturn);
  }

  // Avoid call to flashman twice from provision, check if data is valid
  if (
    cacheGetNextFirmwareVersionIDX === callidx &&
    cacheGetNextFirmwareVersionDATA &&
    cacheGetNextFirmwareVersionDATA.message
  ) {
    return callback(null, cacheGetNextFirmwareVersionDATA);
  }

  // Check if params is valid
  if (!params || !params.productClass || !params.version) {
    const toReturn = {
      success: false,
      message: 'Incomplete arguments',
      version: null,
      filename: null,
    };
    return callback(null, toReturn);
  }

  // Call Flashman
  let route = `product-class/${encodeURIComponent(params.productClass)}` +
    `/version/${encodeURIComponent(params.version)}/next-firmware`;
  if (params.vendor) {
    route += `?vendor=${encodeURIComponent(params.vendor)}`;
  }
  let response = await sendFlashmanRequest('GET', route, {});

  if (!response || !response.data) {
    cacheGetNextFirmwareVersionIDX = callidx;
    cacheGetNextFirmwareVersionDATA = {
      success: false,
      message: 'Error contacting Flashman',
      version: null,
      filename: null,
    };
    return callback(null, cacheGetNextFirmwareVersionDATA);
  }

  cacheGetNextFirmwareVersionIDX = callidx;
  cacheGetNextFirmwareVersionDATA = {
    success: true,
    message: 'OK',
    version: response.data.nextVersion || null,
    filename: response.data.filename || null,
  };
  return callback(null, cacheGetNextFirmwareVersionDATA);
};

let cacheSendCustomScriptEventIDX = '';
let cacheSendCustomScriptEventDATA = {};
/**
 * Calls Flashman to register a custom script event for a device.
 *
 * @param {array<object|string>} args - Array of objects with the arguments.
 * @param {function|undefined} callback - Callback function.
 *
 * @return {void} It doesn't return anything as it is not needed
 */
async function sendCustomScriptEvent(args, callback) {
  let params;
  const callidx = args[1];

  try {
    params = JSON.parse(args[0]);
  } catch (error) {
    cacheSendCustomScriptEventDATA = {
      success: false,
      message: 'Invalid JSON in sendCustomScriptEvent',
    };
    return callback(null, cacheSendCustomScriptEventDATA);
  }

  // Avoid call to flashman twice from provision
  if (cacheSendCustomScriptEventIDX === callidx) {
    return callback(null, cacheSendCustomScriptEventDATA);
  }

  // Validate input
  if (!params || !params.acsId || !params.event) {
    cacheSendCustomScriptEventIDX = callidx;
    cacheSendCustomScriptEventDATA = {
      success: false,
      message: 'Incomplete arguments in sendCustomScriptEvent',
    };
    return callback(null, cacheSendCustomScriptEventDATA);
  }

  // Send the request to Flashman
  const url = `acs-id/${encodeURIComponent(params.acsId)}/script` +
    `/event/${encodeURIComponent(params.event)}`;
  const result = await sendFlashmanRequest('POST', url, params);

  // Save the result in cache and return it
  cacheSendCustomScriptEventIDX = callidx;
  cacheSendCustomScriptEventDATA = result;
  return callback(null, cacheSendCustomScriptEventDATA);
}

let cacheSendCustomScriptExecutionRequestIDX = '';
let cacheSendCustomScriptExecutionRequestDATA = {};
/**
 * Calls Flashman to register a custom script execution request for a device.
 *
 * @param {array<object|string>} args - Array of objects with the arguments.
 * @param {function|undefined} callback - Callback function.
 *
 * @return {void} It doesn't return anything as it is not needed
 */
async function sendCustomScriptExecutionRequest(args, callback) {
  let params;
  const callidx = args[1];

  try {
    params = JSON.parse(args[0]);
  } catch (error) {
    cacheSendCustomScriptExecutionRequestDATA = {
      success: false,
      message: 'Invalid JSON in sendCustomScriptExecutionRequest',
    };
    return callback(null, cacheSendCustomScriptExecutionRequestDATA);
  }

  // Avoid call to flashman twice from provision
  if (cacheSendCustomScriptExecutionRequestIDX === callidx) {
    return callback(null, cacheSendCustomScriptExecutionRequestDATA);
  }

  // Validate input
  if (!params || !params.acsId || !params.mac) {
    cacheSendCustomScriptExecutionRequestIDX = callidx;
    cacheSendCustomScriptExecutionRequestDATA = {
      success: false,
      message: 'Incomplete arguments in sendCustomScriptExecutionRequest',
    };
    return callback(null, cacheSendCustomScriptExecutionRequestDATA);
  }

  // Check if there are events on Redis (if online) for the given ACS ID
  // If exists proceed, otherwise add to cache and return
  let redisReady = false;
  try {
    redisReady = !!(await connectRedis());
  } catch (error) {
    console.error('Redis unavailable: ' + error);
  }
  if (redisReady) {
    try {
      let eventCount = await redisClient.lLen(
        CUSTOM_SCRIPT_EVENTS_REDIS_PREFIX + params.acsId,
      );
      if (eventCount === 0) {
        cacheSendCustomScriptExecutionRequestIDX = callidx;
        cacheSendCustomScriptExecutionRequestDATA = {
          success: true,
          message: 'Nothing to execute. Adding to cache.',
        };
        return callback(null, cacheSendCustomScriptExecutionRequestDATA);
      }
    } catch (error) {
      // Redis went down between the connection check and the command;
      // fall through and proceed with the Flashman request
      console.error('Error checking Redis events: ' + error);
    }
  }

  // Send the request to Flashman
  const url = `acs-id/${encodeURIComponent(params.acsId)}/script/initiate`;
  const result = await sendFlashmanRequest('POST', url, params);

  // Save the result in cache and return it
  cacheSendCustomScriptExecutionRequestIDX = callidx;
  cacheSendCustomScriptExecutionRequestDATA = result;
  return callback(null, cacheSendCustomScriptExecutionRequestDATA);
}

/**
 * @exports controllers/external-genieacs/devices-api
 */

// Used on provisions
exports.getMultiLanProvision = getMultiLanProvision;
exports.getDeviceModelFields = getDeviceModelFields;
exports.checkNeedConfigurationFile = checkNeedConfigurationFile;
exports.checkNeedConfigurationFileOnWAN = checkNeedConfigurationFileOnWAN;
exports.deleteTaskCallbacks = deleteTaskCallbacks;
exports.getDeviceFields = getDeviceFields;
exports.doFlashmanSync = doFlashmanSync;
exports.syncDeviceData = syncDeviceData;
exports.syncDeviceDiagnostics = syncDeviceDiagnostics;
exports.getChosenWan = getChosenWan;
exports.getTr069Wan = getTr069Wan;
exports.getMACField = getMACField;
exports.getFirmwareFile = getFirmwareFile;
exports.getNextFirmwareVersion = getNextFirmwareVersion;
exports.sendCustomScriptEvent = sendCustomScriptEvent;
exports.sendCustomScriptExecutionRequest = sendCustomScriptExecutionRequest;