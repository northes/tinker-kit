cask "tinker-kit" do
  version "0.27.1"
  sha256 "96721bad8536db0cf8b0f23a6e86e02c8e0d4c9f432bfa939fb46a3be90b20ac"

  url "https://github.com/northes/tinker-kit/releases/download/v#{version}/TinkerKit-#{version}-darwin-universal.dmg"
  name "TinkerKit"
  desc "Desktop developer toolbox"
  homepage "https://github.com/northes/tinker-kit"

  auto_updates true
  depends_on macos: ">= :monterey"

  app "TinkerKit.app"
end
