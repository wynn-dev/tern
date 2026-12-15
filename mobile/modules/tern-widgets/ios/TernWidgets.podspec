require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |spec|
  spec.name = 'TernWidgets'
  spec.version = package['version']
  spec.summary = package['description']
  spec.license = package['license']
  spec.author = package['author']
  spec.homepage = package['homepage']
  spec.platforms = { :ios => '17.0' }
  spec.swift_version = '5.9'
  spec.source = { git: '' }
  spec.static_framework = true
  spec.dependency 'ExpoModulesCore'
  spec.source_files = '*.swift'
end
