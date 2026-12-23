# Generate a standalone UI test runner, without adding a test target to the production app.
require 'xcodeproj'
project = Xcodeproj::Project.new('Driver.xcodeproj')
target = project.new_target(:ui_test_bundle, 'Driver', :ios, '17.0')
target.add_file_references([project.main_group.new_file('Driver.swift')])
target.build_configurations.each do |config|
  config.build_settings.merge!(
    'SWIFT_VERSION' => '5.0',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'io.github.gauravmm.saddle.uiTests',
    'TARGETED_DEVICE_FAMILY' => '1'
  )
end
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(target)
scheme.add_test_target(target)
scheme.save_as(project.path, 'Driver')
