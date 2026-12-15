/**
 * Vulkan Physical Device Enumerator
 *
 * Directly enumerates physical Vulkan devices via the Vulkan loader using
 * the `koffi` FFI library. This is completely independent of Electron's
 * Chromium/ANGLE GPU info (which reports the DISPLAY GPU, often SwiftShader)
 * and gives us the raw physical devices that the NCNN backend will actually
 * see via `upscayl-bin`.
 *
 * The Vulkan loader is loaded dynamically:
 *   - Windows: vulkan-1.dll
 *   - Linux:   libvulkan.so.1
 *   - macOS:   libvulkan.dylib
 */

import koffi from "koffi";
import os from "os";

// ---------------------------------------------------------------------------
// Vulkan constants
// ---------------------------------------------------------------------------

/** VK_SUCCESS */
const VK_SUCCESS = 0;

/** VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO */
const VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO = 1;

/** VkPhysicalDeviceType enum values (from vulkan_core.h) */
const VK_PHYSICAL_DEVICE_TYPE_OTHER = 0;
const VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU = 1;
const VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU = 2;
const VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU = 3;
const VK_PHYSICAL_DEVICE_TYPE_CPU = 4;

/** Well-known PCI vendor IDs */
const VENDOR_INTEL = 0x8086;
const VENDOR_NVIDIA = 0x10de;
const VENDOR_AMD = 0x1002;
const VENDOR_GOOGLE = 0x10003; // SwiftShader
const VENDOR_MESA = 0x10005;
const VENDOR_QUALCOMM = 0x0500;
const VENDOR_ARM = 0x41;
const VENDOR_MICROSOFT = 0x0000;
const VENDOR_APPLE = 0x10000;
const VENDOR_IMPORT = 0x10001;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface VulkanDeviceInfo {
  /** Device index as returned by vkEnumeratePhysicalDevices (matches NCNN's -g index) */
  index: number;
  /** Human-readable device name, e.g. "Intel UHD Graphics 770" */
  name: string;
  /** PCI vendor ID (hex), e.g. 0x8086 for Intel */
  vendorId: number;
  /** Vendor name, e.g. "Intel" */
  vendorName: string;
  /** PCI device ID (hex) */
  deviceId: number;
  /** VkPhysicalDeviceType (0=Other, 1=Integrated, 2=Discrete, 3=Virtual, 4=CPU) */
  deviceType: number;
  /** Human-readable device type, e.g. "Integrated GPU" */
  deviceTypeName: string;
  /** Driver version string, e.g. "31.0.1" */
  driverVersion: string;
  /** Vulkan API version supported, e.g. "1.3.0" */
  apiVersion: string;
  /** True if this is a software renderer (SwiftShader, llvmpipe, etc.) */
  isSoftware: boolean;
}

export interface VulkanEnumResult {
  success: boolean;
  devices: VulkanDeviceInfo[];
  error: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function vendorName(id: number): string {
  switch (id) {
    case VENDOR_INTEL:
      return "Intel";
    case VENDOR_NVIDIA:
      return "NVIDIA";
    case VENDOR_AMD:
      return "AMD";
    case VENDOR_GOOGLE:
      return "Google";
    case VENDOR_MESA:
      return "Mesa";
    case VENDOR_QUALCOMM:
      return "Qualcomm";
    case VENDOR_ARM:
      return "ARM";
    case VENDOR_MICROSOFT:
      return "Microsoft";
    case VENDOR_APPLE:
      return "Apple";
    case VENDOR_IMPORT:
      return "Import";
    default:
      return `Unknown (0x${id.toString(16).padStart(4, "0")})`;
  }
}

function deviceTypeName(type: number): string {
  switch (type) {
    case VK_PHYSICAL_DEVICE_TYPE_DISCRETE_GPU:
      return "Discrete GPU";
    case VK_PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU:
      return "Integrated GPU";
    case VK_PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU:
      return "Virtual GPU";
    case VK_PHYSICAL_DEVICE_TYPE_CPU:
      return "CPU";
    default:
      return "Other";
  }
}

/**
 * Detect whether a device is a software renderer.
 * SwiftShader registers with vendorID 0x10003 (Google) and deviceType CPU.
 * llvmpipe/Mesa software also registers as CPU type with Mesa vendor.
 */
function isSoftwareDevice(vendorId: number, deviceName: string): boolean {
  // Google SwiftShader
  if (vendorId === VENDOR_GOOGLE) return true;
  // Mesa software rendering (llvmpipe)
  if (vendorId === VENDOR_MESA && deviceName.toLowerCase().includes("llvmpipe"))
    return true;
  // Generic name-based detection as a safety net
  const lower = deviceName.toLowerCase();
  if (lower.includes("swiftshader")) return true;
  if (lower.includes("llvmpipe")) return true;
  if (lower.includes("software")) return true;
  return false;
}

/** Format a Vulkan version number (driverVersion or apiVersion) as "major.minor.patch" */
function formatVersion(v: number): string {
  if (v === 0) return "Unknown";
  const major = (v >>> 22) & 0x7fffff;
  const minor = (v >>> 12) & 0x7ff;
  const patch = v & 0xfff;
  return `${major}.${minor}.${patch}`;
}

/** Get the platform-specific Vulkan loader library path */
export function getVulkanLoaderName(): string {
  const platform = os.platform();
  if (platform === "win32") return "vulkan-1.dll";
  if (platform === "linux") return "libvulkan.so.1";
  if (platform === "darwin") return "libvulkan.dylib";
  return "";
}

// ---------------------------------------------------------------------------
// Vulkan struct definitions (koffi)
// ---------------------------------------------------------------------------

/**
 * VkPhysicalDeviceProperties — we only define the fields we need.
 * The full struct is much larger (limits + sparseProperties), but Vulkan
 * writes the entire struct. We allocate a generous raw buffer and decode
 * only the fields we care about from the beginning of it.
 *
 * Layout (first 292 bytes):
 *   offset 0:   vendorID            uint32
 *   offset 4:   deviceID            uint32
 *   offset 8:   pipelineCacheUUID   uint8[16]
 *   offset 24:  deviceName          char[256]   (VK_MAX_PHYSICAL_DEVICE_NAME_SIZE)
 *   offset 280: driverVersion       uint32
 *   offset 284: deviceType          int32       (VkPhysicalDeviceType)
 */
let PropsStructType: ReturnType<typeof koffi.struct> | null = null;

function getPropsStruct(): ReturnType<typeof koffi.struct> {
  if (!PropsStructType) {
    PropsStructType = koffi.struct("VkPhysicalDeviceProperties", {
      vendorID: "uint32",
      deviceID: "uint32",
      pipelineCacheUUID: koffi.array("uint8", 16),
      deviceName: koffi.array("char", 256),
      driverVersion: "uint32",
      deviceType: "int32",
    });
  }
  return PropsStructType;
}

/** Size of the full VkPhysicalDeviceProperties struct (approximate, for safe buffer allocation) */
const PROPS_BUFFER_SIZE = 2048;

// ---------------------------------------------------------------------------
// Main enumeration function
// ---------------------------------------------------------------------------

export async function enumerateVulkanDevices(): Promise<VulkanEnumResult> {
  const libName = getVulkanLoaderName();
  if (!libName) {
    return {
      success: false,
      devices: [],
      error: "Vulkan loader not available on this platform",
    };
  }

  let lib: any;
  try {
    lib = koffi.load(libName);
  } catch (e: any) {
    return {
      success: false,
      devices: [],
      error: `Failed to load Vulkan loader (${libName}): ${e.message}`,
    };
  }

  // Define Vulkan function prototypes
  // VkResult vkCreateInstance(const VkInstanceCreateInfo* pCreateInfo, VkAllocator* pAllocator, VkInstance* pInstance)
  const vkCreateInstance = lib.func(
    "int32 vkCreateInstance(const void *pCreateInfo, void *pAllocator, void *pInstance)",
  );

  // VkResult vkEnumeratePhysicalDevices(VkInstance instance, uint32_t* pCount, VkPhysicalDevice* pPhysicalDevices)
  const vkEnumeratePhysicalDevices = lib.func(
    "int32 vkEnumeratePhysicalDevices(void *instance, uint32 *pCount, void *pPhysicalDevices)",
  );

  // void vkGetPhysicalDeviceProperties(VkPhysicalDevice physicalDevice, VkPhysicalDeviceProperties* pProperties)
  const vkGetPhysicalDeviceProperties = lib.func(
    "void vkGetPhysicalDeviceProperties(void *physicalDevice, void *pProperties)",
  );

  // void vkDestroyInstance(VkInstance instance, VkAllocator* pAllocator)
  const vkDestroyInstance = lib.func(
    "void vkDestroyInstance(void *instance, void *pAllocator)",
  );

  // Allocate a zeroed VkInstanceCreateInfo struct
  // Minimal: sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO (1), everything else 0
  // VkInstanceCreateInfo layout:
  //   offset 0:  sType                int32
  //   offset 4:  pNext                pointer (8 bytes, but we zero it)
  //   offset 16: pApplicationInfo     pointer
  //   offset 24: enabledLayerCount    uint32
  //   offset 32: ppEnabledLayerNames  pointer
  //   offset 40: enabledExtensionCount uint32
  //   offset 48: ppEnabledExtensionNames pointer
  const createInfoSize = 56;
  const createInfoBuf = koffi.alloc(koffi.array("uint8", createInfoSize), 1);
  // Set sType = VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO (1) via an int32 struct at offset 0
  const createInfoHeader = koffi.struct("CreateInfoHeader", {
    sType: "int32",
    pNext: koffi.pointer("void"),
    pApplicationInfo: koffi.pointer("void"),
    enabledLayerCount: "uint32",
    ppEnabledLayerNames: koffi.pointer(koffi.pointer("char")),
    enabledExtensionCount: "uint32",
    ppEnabledExtensionNames: koffi.pointer(koffi.pointer("char")),
  });
  koffi.encode(createInfoBuf, createInfoHeader, {
    sType: VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO,
    pNext: BigInt(0),
    pApplicationInfo: BigInt(0),
    enabledLayerCount: 0,
    ppEnabledLayerNames: BigInt(0),
    enabledExtensionCount: 0,
    ppEnabledExtensionNames: BigInt(0),
  });

  // Allocate space for the VkInstance handle (8-byte pointer)
  const instancePtr = koffi.alloc("void *", 1);

  // Create the Vulkan instance
  const createResult = vkCreateInstance(createInfoBuf, null, instancePtr);
  if (createResult !== VK_SUCCESS) {
    return {
      success: false,
      devices: [],
      error: `vkCreateInstance failed with VkResult ${createResult}`,
    };
  }

  // Decode the instance handle
  const instance = koffi.decode(instancePtr, "void *") as bigint;

  try {
    // First call vkEnumeratePhysicalDevices with null pPhysicalDevices to get the count
    const countPtr = koffi.alloc("uint32", 1);
    const countResult = vkEnumeratePhysicalDevices(instance, countPtr, null);
    if (countResult !== VK_SUCCESS) {
      return {
        success: false,
        devices: [],
        error: `vkEnumeratePhysicalDevices (count) failed with VkResult ${countResult}`,
      };
    }

    const deviceCount = koffi.decode(countPtr, "uint32") as number;
    if (deviceCount === 0) {
      return {
        success: true,
        devices: [],
        error: null,
      };
    }

    // Allocate an array of VkPhysicalDevice handles (each is a void* = 8 bytes)
    const deviceArraySize = deviceCount * 8;
    const deviceArray = koffi.alloc(koffi.array("uint8", deviceArraySize), 1);

    // Second call to get the actual device handles
    const enumerateResult = vkEnumeratePhysicalDevices(
      instance,
      countPtr,
      deviceArray,
    );
    if (enumerateResult !== VK_SUCCESS) {
      return {
        success: false,
        devices: [],
        error: `vkEnumeratePhysicalDevices (list) failed with VkResult ${enumerateResult}`,
      };
    }

    // Allocate a raw buffer for VkPhysicalDeviceProperties (large enough for the full struct)
    const propsBuffer = koffi.alloc(koffi.array("uint8", PROPS_BUFFER_SIZE), 1);
    const Props = getPropsStruct();

    const devices: VulkanDeviceInfo[] = [];

    for (let i = 0; i < deviceCount; i++) {
      // Read the device handle (void* = 8 bytes) from the device array
      const handleOffset = i * 8;
      // koffi doesn't easily read a pointer from a byte array at an offset,
      // so we decode the whole array as uint64 pointers
      const handleArray = koffi.array("uint64", deviceCount);
      const handles = koffi.decode(deviceArray, handleArray) as bigint[];
      const deviceHandle = handles[i];

      // Get device properties
      vkGetPhysicalDeviceProperties(deviceHandle, propsBuffer);

      // Decode the properties struct from the buffer
      const props = koffi.decode(propsBuffer, Props) as {
        vendorID: number;
        deviceID: number;
        deviceName: string | string[];
        driverVersion: number;
        deviceType: number;
      };

      // deviceName is a char[256] array — koffi may return it as a string or array
      let nameStr: string;
      if (typeof props.deviceName === "string") {
        nameStr = props.deviceName;
      } else if (Array.isArray(props.deviceName)) {
        // koffi returns char arrays as arrays of single-char strings; join and strip nulls
        nameStr = (props.deviceName as unknown as string[])
          .join("")
          .replace(/\0/g, "")
          .trim();
      } else {
        nameStr = "Unknown";
      }

      const vendorId = props.vendorID;
      const isSoftware = isSoftwareDevice(vendorId, nameStr);

      devices.push({
        index: i,
        name: nameStr,
        vendorId,
        vendorName: vendorName(vendorId),
        deviceId: props.deviceID,
        deviceType: props.deviceType,
        deviceTypeName: deviceTypeName(props.deviceType),
        driverVersion: formatVersion(props.driverVersion),
        apiVersion: "", // apiVersion is in VkPhysicalDeviceProperties but we didn't define that field; we'll fill it from the instance if needed
        isSoftware,
      });
    }

    return {
      success: true,
      devices,
      error: null,
    };
  } finally {
    // Destroy the Vulkan instance
    try {
      vkDestroyInstance(instance, null);
    } catch {
      // ignore cleanup errors
    }
  }
}
